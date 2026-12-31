import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import worker, {
  getEnvHealthReport,
  REQUIRED_HEALTH_ENV_VARS,
  resolveGuestIpHashSecret,
  type Env,
} from "../../workers/api/src/index";

function createBaseEnv(overrides: Partial<Env> = {}): Env {
  return {
    ALLOWED_ORIGINS: "https://adlix.pages.dev,http://localhost:3000",
    ADLIX_CACHE_KV: {
      async get() {
        return null;
      },
      async put() {},
      async delete() {},
    },
    ...overrides,
  };
}

test("resolveGuestIpHashSecret follows fallback order: GUEST_IP_HASH_SECRET -> SUPABASE_SERVICE_ROLE_KEY -> internal string", () => {
  assert.equal(
    resolveGuestIpHashSecret({
      GUEST_IP_HASH_SECRET: "guest-secret",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
    }),
    "guest-secret"
  );

  assert.equal(
    resolveGuestIpHashSecret({
      GUEST_IP_HASH_SECRET: "",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
    }),
    "service-role"
  );

  assert.equal(
    resolveGuestIpHashSecret({
      GUEST_IP_HASH_SECRET: "   ",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
    }),
    "service-role"
  );

  const fallback = resolveGuestIpHashSecret({
    GUEST_IP_HASH_SECRET: "",
    SUPABASE_SERVICE_ROLE_KEY: "",
  });
  assert.ok(typeof fallback === "string" && fallback.length > 0);
  assert.equal(resolveGuestIpHashSecret(undefined), fallback);
});

test("worker never crashes with Imported HMAC key length (0) when GUEST_IP_HASH_SECRET is missing or empty", async () => {
  const env = createBaseEnv({
    GUEST_IP_HASH_SECRET: "",
    SUPABASE_SERVICE_ROLE_KEY: "",
  });

  const usageRes = await worker.fetch(
    new Request("https://api.example.com/api/v1/usage", {
      headers: { Origin: "http://localhost:3000" },
    }),
    env
  );
  assert.equal(usageRes.status, 200);
  assert.equal(usageRes.headers.get("Access-Control-Allow-Origin"), "http://localhost:3000");
  const usageBody = (await usageRes.json()) as {
    plan: string;
    quota: { limit: number; used: number; remaining: number };
    search: { monthlyUsed: number; monthlyCeiling: number };
  };
  assert.equal(usageBody.plan, "guest");
  assert.equal(usageBody.quota.limit, 5);
  assert.equal(usageBody.quota.used, 0);
  assert.equal(usageBody.quota.remaining, 5);
  assert.equal(usageBody.search.monthlyUsed, 0);
  assert.equal(usageBody.search.monthlyCeiling, 800);

  const notFoundRes = await worker.fetch(
    new Request("https://api.example.com/api/v1/unknown", {
      headers: { Origin: "https://adlix.pages.dev" },
    }),
    {} as Env
  );
  assert.equal(notFoundRes.status, 404);
});

test("GET /api/v1/health reports ok: true and required env vars by name only, never values", async () => {
  const secretSentinel = "super-secret-do-not-leak-987654321";
  const env = createBaseEnv({
    GROQ_API_KEY: `gsk_${secretSentinel}`,
    GEMINI_API_KEY: `AIza_${secretSentinel}`,
    SUPABASE_URL: "https://xyz.supabase.co",
    GUEST_IP_HASH_SECRET: "",
  });

  const res = await worker.fetch(
    new Request("https://api.example.com/api/v1/health", {
      headers: { Origin: "https://adlix.pages.dev" },
    }),
    env
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://adlix.pages.dev");
  assert.equal(res.headers.get("Content-Type"), "application/json");

  const rawText = await res.text();
  assert.equal(rawText.includes(secretSentinel), false);
  assert.equal(rawText.includes("xyz.supabase.co"), false);

  const json = JSON.parse(rawText) as {
    ok: boolean;
    env: ReturnType<typeof getEnvHealthReport>;
  };

  assert.equal(json.ok, true);
  assert.deepEqual(
    [...json.env.present, ...json.env.missing].sort(),
    [...REQUIRED_HEALTH_ENV_VARS].sort()
  );
  assert.equal(json.env.status.GROQ_API_KEY, "present");
  assert.equal(json.env.status.GEMINI_API_KEY, "present");
  assert.equal(json.env.status.SUPABASE_URL, "present");
  assert.equal(json.env.status.OPENROUTER_API_KEY, "missing");
  assert.equal(json.env.status.TAVILY_API_KEY, "missing");
  assert.equal(json.env.status.GUEST_IP_HASH_SECRET, "missing");
  assert.equal(json.env.status.SUPABASE_ANON_KEY, "missing");
  assert.equal(json.env.status.SUPABASE_SERVICE_ROLE_KEY, "missing");
});

test("unexpected runtime errors return JSON 500 with CORS headers instead of throwing", async () => {
  const brokenEnv = createBaseEnv({
    ADLIX_CACHE_KV: {
      async get() {
        throw new Error("KV binding blew up");
      },
      async put() {},
      async delete() {},
    },
  });

  const res = await worker.fetch(
    new Request("https://api.example.com/api/v1/models", {
      headers: { Origin: "http://localhost:3000" },
    }),
    brokenEnv
  );

  assert.equal(res.status, 500);
  assert.equal(res.headers.get("Content-Type"), "application/json");
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "http://localhost:3000");

  const body = (await res.json()) as { code: string; message: string };
  assert.equal(body.code, "INTERNAL_ERROR");
  assert.match(body.message, /KV binding blew up/);
});

test("workers/api/wrangler.toml preserves keep_vars = true", () => {
  const toml = fs.readFileSync(path.resolve("workers/api/wrangler.toml"), "utf8");
  assert.match(toml, /^\s*keep_vars\s*=\s*true\s*$/m);
});
