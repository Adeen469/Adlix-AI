import { handleAuth, sessionUser, getByokCredential } from "./auth";
export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface RateLimiterLike {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  GROQ_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  GEMINI_API_KEY?: string;
  TAVILY_API_KEY?: string;
  GUEST_IP_HASH_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  ADLIX_CACHE_KV?: KVNamespaceLike;
  RATE_LIMITER?: RateLimiterLike;
  AUTH_PEPPER?: string;
  GMAIL_USER?: string;
  GMAIL_APP_PASSWORD?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APP_URL?: string;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export const REQUIRED_HEALTH_ENV_VARS = [
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "GEMINI_API_KEY",
  "TAVILY_API_KEY",
  "GUEST_IP_HASH_SECRET",
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "AUTH_PEPPER",
  "GMAIL_USER",
  "GMAIL_APP_PASSWORD",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "APP_URL",
] as const;

export function resolveGuestIpHashSecret(env?: Partial<Env> | null): string {
  if (typeof env?.GUEST_IP_HASH_SECRET === "string" && env.GUEST_IP_HASH_SECRET.trim().length > 0) {
    return env.GUEST_IP_HASH_SECRET;
  }
  if (
    typeof env?.SUPABASE_SERVICE_ROLE_KEY === "string" &&
    env.SUPABASE_SERVICE_ROLE_KEY.trim().length > 0
  ) {
    return env.SUPABASE_SERVICE_ROLE_KEY;
  }
  return "";
}

export function getEnvHealthReport(env?: Partial<Env> | null): {
  present: string[];
  missing: string[];
  status: Record<string, "present" | "missing">;
} {
  const envRecord = (env ?? {}) as Record<string, unknown>;
  const present: string[] = [];
  const missing: string[] = [];
  const status: Record<string, "present" | "missing"> = {};

  for (const name of REQUIRED_HEALTH_ENV_VARS) {
    const val = envRecord[name];
    const isPresent = typeof val === "string" && val.trim().length > 0;
    if (isPresent) {
      present.push(name);
      status[name] = "present";
    } else {
      missing.push(name);
      status[name] = "missing";
    }
  }

  return { present, missing, status };
}

const DEPRECATED_MODELS = new Set([
  "llama-3.1-8b-instant",
  "llama-3.3-70b-versatile",
  "qwen/qwen3.6-27b",
  "groq/compound",
  "groq/compound-mini",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-pro",
  "gemini-2.0-flash",
  "gemini-2.0-pro",
]);

function corsHeaders(origin: string | null, env?: Partial<Env> | null): Record<string, string> {
  const allowed = (env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin = origin && allowed.includes(origin) ? origin : allowed[0] || "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Guest-Id",
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
  if (allowOrigin) headers["Access-Control-Allow-Origin"] = allowOrigin;
  return headers;
}

async function hmacSha256Hex(secret: string, value: string): Promise<string> {
  const enc = new TextEncoder();
  if (typeof secret !== "string" || secret.trim().length === 0) {
    throw new Error("GUEST_IP_HASH_SECRET is not configured");
  }
  const effectiveSecret = secret;
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(effectiveSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(value));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function resolveGuestId(
  request: Request,
  env: Env
): Promise<{ guestId: string; signed: string }> {
  const secret = resolveGuestIpHashSecret(env);
  const cookie = request.headers.get("Cookie") || "";
  const cookieMatch = cookie.match(/(?:^|;\s*)adlix_guest=([^;]+)/);
  const candidates = [
    cookieMatch ? decodeURIComponent(cookieMatch[1]) : "",
    request.headers.get("X-Guest-Id") || "",
  ];
  for (const candidate of candidates) {
    const dot = candidate.lastIndexOf(".");
    if (dot <= 0) continue;
    const id = candidate.slice(0, dot);
    const sig = candidate.slice(dot + 1);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f]{64}$/i.test(sig)) continue;
    const expected = await hmacSha256Hex(secret, `guest-id:${id}`);
    if (expected === sig) return { guestId: id, signed: candidate };
  }
  const guestId = crypto.randomUUID();
  const sig = await hmacSha256Hex(secret, `guest-id:${guestId}`);
  return { guestId, signed: `${guestId}.${sig}` };
}

function guestCookieHeader(signed: string): string {
  return `adlix_guest=${encodeURIComponent(signed)}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=None`;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeIp(raw: string): string {
  const ip = raw.split(",")[0]?.trim() || "127.0.0.1";
  if (ip.includes(":") && !ip.includes(".")) {
    return `${ip.split(":").slice(0, 4).join(":")}::/64`;
  }
  return ip;
}

async function supabaseRpc(env: Env, fn: string, params: Record<string, unknown>) {
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || "";
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(`Supabase RPC ${fn} failed (${res.status})`);
  }
  return res.json();
}

async function verifySupabaseJwt(env: Env, authHeader: string | null): Promise<string | null> {
  if (!authHeader?.startsWith("Bearer ")) return null;
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { id?: string };
  return data.id ?? null;
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
    let cors: Record<string, string> = {};
    try {
      const origin = request.headers.get("Origin");
      cors = corsHeaders(origin, env);
      const url = new URL(request.url);

      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: cors });
      }

      const authResponse = await handleAuth(request, env, url);
      if (authResponse) {
        const headers = new Headers(authResponse.headers);
        Object.entries(cors).forEach(([k, v]) => headers.set(k, v));
        return new Response(authResponse.body, { status: authResponse.status, headers });
      }

      // GET|HEAD /api/v1/health
      if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/api/v1/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            service: "adlix-api",
            timestamp: new Date().toISOString(),
            env: getEnvHealthReport(env),
          }),
          {
            status: 200,
            headers: {
              ...cors,
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
            },
          }
        );
      }

      const rawIp = request.headers.get("CF-Connecting-IP") || "127.0.0.1";
      const ipHash = await hmacSha256Hex(resolveGuestIpHashSecret(env), normalizeIp(rawIp));

      if (env.RATE_LIMITER && (url.pathname === "/api/v1/chat" || url.pathname === "/api/v1/search")) {
        const { success } = await env.RATE_LIMITER.limit({ key: ipHash });
        if (!success) {
          return new Response(
            JSON.stringify({ code: "RATE_LIMITED", message: "Too many requests. Slow down briefly." }),
            { status: 429, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } }
          );
        }
      }

      const session = await sessionUser(env, request).catch(() => null);
      const userId = session?.id || (await verifySupabaseJwt(env, request.headers.get("Authorization")));

    // POST /api/v1/tts (human-like voice for the call mode, Groq Orpheus)
    if (request.method === "POST" && url.pathname === "/api/v1/tts") {
      if (!env.GROQ_API_KEY) {
        return new Response(JSON.stringify({ code: "TTS_UNAVAILABLE" }), {
          status: 503, headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const body = (await request.json().catch(() => ({}))) as { text?: string; voice?: string };
      const text = String(body.text || "").slice(0, 1500).trim();
      const voice = ["troy", "austin", "daniel", "hannah", "autumn", "diana"].includes(
        String(body.voice || "")
      )
        ? String(body.voice)
        : "troy";
      if (!text) {
        return new Response(JSON.stringify({ code: "EMPTY_TEXT" }), {
          status: 400, headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const upstream = await fetch("https://api.groq.com/openai/v1/audio/speech", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.GROQ_API_KEY}`,
        },
        body: JSON.stringify({
          model: "canopylabs/orpheus-v1-english",
          voice,
          input: text,
          response_format: "wav",
        }),
      });
      if (!upstream.ok || !upstream.body) {
        return new Response(JSON.stringify({ code: "TTS_FAILED", status: upstream.status }), {
          status: 502, headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      return new Response(upstream.body, {
        headers: { ...cors, "Content-Type": "audio/wav", "Cache-Control": "no-store" },
      });
    }

    // GET /api/v1/usage
    if (request.method === "GET" && url.pathname === "/api/v1/usage") {
      if (userId) {
        const summary = await supabaseRpc(env, "get_usage_summary", { p_user_id: userId });
        return new Response(JSON.stringify({ plan: "free", quota: summary, accuracy: "provider-reported" }), {
          headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
        });
      }
      const guest = await resolveGuestId(request, env);
      return new Response(
        JSON.stringify({
          plan: "guest",
          guestId: guest.signed,
          quota: {
            limit: 5,
            used: 0,
            reserved: 0,
            remaining: 5,
            unit: "messages",
            windowEndsAt: new Date(Date.now() + 86400000).toISOString(),
          },
          search: {
            monthlyUsed: 0,
            monthlyCeiling: 800,
            remaining: 800,
          },
          accuracy: "server-enforced",
        }),
        {
          headers: {
            ...cors,
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Set-Cookie": guestCookieHeader(guest.signed),
          },
        }
      );
    }

    // GET /api/v1/models (KV-cached public allowlist)
    if (request.method === "GET" && url.pathname === "/api/v1/models") {
      const cacheKey = `models:${userId ? "free" : "guest"}`;
      const cached = await env.ADLIX_CACHE_KV?.get(cacheKey);
      if (cached) {
        return new Response(cached, {
          headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
        });
      }
      const payload = JSON.stringify({
        tier: userId ? "free" : "guest",
        models: [
          { id: "auto", label: "Auto (Fastest Free)", provider: "groq", tier: "guest" },
          { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B (Groq)", provider: "groq", tier: "guest" },
          { id: "openrouter/free", label: "OpenRouter Free Router", provider: "openrouter", tier: "guest" },
          { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite", provider: "gemini", tier: "guest" },
          ...(userId
            ? [
                { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B (Groq)", provider: "groq", tier: "free" },
                { id: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B (Groq)", provider: "groq", tier: "free" },
                { id: "gemini-helium", label: "Gemini Helium", provider: "gemini", tier: "free" },
              { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", provider: "gemini", tier: "free" },
              ]
            : []),
        ],
      });
      await env.ADLIX_CACHE_KV?.put(cacheKey, payload, { expirationTtl: 300 });
      return new Response(payload, {
        headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
      });
    }


    // POST /api/v1/memory/learn — Adlix learns durable facts and
    // behaviour preferences from the user's own message, so future
    // answers adapt to them. Sensitive data is never stored.
    if (request.method === "POST" && url.pathname === "/api/v1/memory/learn") {
      const json = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      if (!userId) return json({ ok: false }, 401);
      const learnBody = (await request.json().catch(() => ({}))) as any;
      const text = String(learnBody.text || "").slice(0, 2000).trim();
      if (text.length < 12 || !env.GROQ_API_KEY) return json({ ok: true, learned: [] });
      try {
        const ai = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.GROQ_API_KEY}`,
          },
          body: JSON.stringify({
            model: "openai/gpt-oss-20b",
            max_tokens: 300,
            reasoning_effort: "low",
            messages: [
              {
                role: "system",
                content:
                  'Extract durable facts about the user and their behaviour preferences (language, answer length/style, interests, studies, work, goals) from their message. Return ONLY a JSON array of short strings, max 3. Empty array if nothing durable. NEVER include passwords, API keys, OTPs, bank/card numbers, addresses, phone numbers, or health details.',
              },
              { role: "user", content: text },
            ],
          }),
        });
        if (!ai.ok) return json({ ok: true, learned: [] });
        const data = (await ai.json()) as any;
        const raw = String(data?.choices?.[0]?.message?.content || "[]");
        const match = raw.match(/\[[\s\S]*\]/);
        const facts: string[] = match
          ? (JSON.parse(match[0]) as unknown[])
              .filter((f): f is string => typeof f === "string")
              .map((f) => f.trim().slice(0, 240))
              .filter(Boolean)
              .slice(0, 3)
          : [];
        if (facts.length === 0) return json({ ok: true, learned: [] });
        const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || "";
        const existingRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/memories?user_id=eq.${userId}&select=content&order=created_at.desc&limit=50`,
          { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
        );
        const existing: string[] = existingRes.ok
          ? ((await existingRes.json()) as any[]).map((r) => String(r.content).toLowerCase())
          : [];
        const fresh = facts.filter((f) => !existing.includes(f.toLowerCase()));
        if (fresh.length > 0) {
          await fetch(`${env.SUPABASE_URL}/rest/v1/memories`, {
            method: "POST",
            headers: {
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              "Content-Type": "application/json",
              Prefer: "return=minimal",
            },
            body: JSON.stringify(fresh.map((content) => ({ user_id: userId, content }))),
          });
        }
        return json({ ok: true, learned: fresh });
      } catch {
        return json({ ok: true, learned: [] });
      }
    }

    // POST /api/v1/search (Tavily Basic Search + KV Query Cache)
    if (request.method === "POST" && url.pathname === "/api/v1/search") {
      if (!env.TAVILY_API_KEY) {
        return new Response(
          JSON.stringify({ code: "SEARCH_UNAVAILABLE", message: "Tavily API key not configured." }),
          { status: 503, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } }
        );
      }
      const body = (await request.json()) as { query?: string; topic?: "general" | "news" };
      const q = (body.query || "").trim();
      if (q.length < 2) {
        return new Response(JSON.stringify({ code: "VALIDATION_ERROR", message: "Query too short." }), {
          status: 400,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }

      const qHash = await sha256Hex(`${body.topic || "general"}:${q.toLowerCase()}`);
      const cached = await env.ADLIX_CACHE_KV?.get(`search:${qHash}`);
      if (cached) {
        return new Response(cached, { headers: { ...cors, "Content-Type": "application/json" } });
      }

      const tavilyRes = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.TAVILY_API_KEY}`,
        },
        body: JSON.stringify({
          query: q,
          topic: body.topic || "general",
          search_depth: "basic",
          max_results: 5,
          include_answer: false,
          include_raw_content: false,
          include_images: false,
          include_usage: true,
          safe_search: true,
        }),
      });

      if (!tavilyRes.ok) {
        return new Response(
          JSON.stringify({ code: "SEARCH_UNAVAILABLE", message: "Tavily Search unavailable." }),
          { status: 503, headers: { ...cors, "Content-Type": "application/json" } }
        );
      }

      const data = (await tavilyRes.json()) as {
        results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }>;
      };
      const retrievedAt = new Date().toISOString();
      const sources = (data.results || [])
        .filter((r) => r.url && r.title)
        .map((r) => ({
          title: r.title!,
          url: r.url!,
          domain: new URL(r.url!).hostname.replace(/^www\./, ""),
          snippet: (r.content || "").slice(0, 600),
          publishedAt: r.published_date,
          provider: "tavily" as const,
          retrievedAt,
        }));

      const payload = JSON.stringify({ sources });
      await env.ADLIX_CACHE_KV?.put(`search:${qHash}`, payload, { expirationTtl: 900 });
      return new Response(payload, { headers: { ...cors, "Content-Type": "application/json" } });
    }

    // POST /api/v1/share (create a read-only share link for a chat)
    if (request.method === "POST" && url.pathname === "/api/v1/share") {
      if (!userId) {
        return new Response(JSON.stringify({ code: "SIGN_IN_REQUIRED", message: "Sign in to share a chat." }), {
          status: 401, headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const body = (await request.json().catch(() => ({}))) as {
        conversationId?: string;
        title?: string;
        messages?: Array<{ role: string; content: string }>;
      };
      const conversationId = String(body.conversationId || "");
      const messages = Array.isArray(body.messages) ? body.messages.slice(0, 200) : [];
      if (!/^[0-9a-f-]{36}$/i.test(conversationId) || messages.length === 0) {
        return new Response(JSON.stringify({ code: "BAD_SHARE", message: "Nothing to share." }), {
          status: 400, headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const tokenBytes = new Uint8Array(24);
      crypto.getRandomValues(tokenBytes);
      const token = Array.from(tokenBytes, (b) => b.toString(16).padStart(2, "0")).join("");
      const tokenHash = await sha256Hex(token);
      const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || "";
      // The chat may only exist locally (e.g. a fresh branch) and not be
      // synced yet; shared_chats has an FK to conversations, so make sure
      // the row exists first. ignore-duplicates never steals another
      // user's conversation: the composite FK then rejects the share.
      await fetch(`${env.SUPABASE_URL}/rest/v1/conversations`, {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "resolution=ignore-duplicates",
        },
        body: JSON.stringify({
          id: conversationId,
          user_id: userId,
          title: String(body.title || "Shared chat").slice(0, 300),
        }),
      }).catch(() => null);
      const insertRes = await fetch(`${env.SUPABASE_URL}/rest/v1/shared_chats`, {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          token_hash: tokenHash,
          conversation_id: conversationId,
          user_id: userId,
          title: String(body.title || "Shared chat").slice(0, 200),
          snapshot_messages: messages,
          is_active: true,
        }),
      });
      if (!insertRes.ok) {
        const detail = (await insertRes.text().catch(() => "")).slice(0, 300);
        console.warn("[adlix] share insert failed", insertRes.status, detail);
        return new Response(JSON.stringify({ code: "SHARE_FAILED", message: `Could not create share link (db ${insertRes.status}).` }), {
          status: 502, headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const rows = (await insertRes.json()) as Array<{ id: string; created_at: string }>;
      return new Response(
        JSON.stringify({ id: rows[0]?.id, token, createdAt: rows[0]?.created_at }),
        { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } }
      );
    }

    // DELETE /api/v1/share/:id (revoke own share link)
    if (request.method === "DELETE" && url.pathname.startsWith("/api/v1/share/")) {
      if (!userId) {
        return new Response(JSON.stringify({ code: "SIGN_IN_REQUIRED" }), {
          status: 401, headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const shareId = url.pathname.replace("/api/v1/share/", "");
      const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || "";
      await fetch(
        `${env.SUPABASE_URL}/rest/v1/shared_chats?id=eq.${encodeURIComponent(shareId)}&user_id=eq.${userId}`,
        {
          method: "PATCH",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ is_active: false }),
        }
      );
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // GET /api/v1/share/:token (Safe projection via hashed token)
    if (request.method === "GET" && url.pathname.startsWith("/api/v1/share/")) {
      const token = url.pathname.replace("/api/v1/share/", "");
      const tokenHash = await sha256Hex(token);
      const cached = await env.ADLIX_CACHE_KV?.get(`share:${tokenHash}`);
      if (cached) {
        return new Response(cached, {
          headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
        });
      }
      const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || "";
      const res = await fetch(
        `${env.SUPABASE_URL}/rest/v1/shared_chats?token_hash=eq.${tokenHash}&is_active=eq.true&select=title,created_at,snapshot_messages`,
        {
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
          },
        }
      );
      const rows = (await res.json()) as Array<{ title: string; created_at: string; snapshot_messages: unknown }>;
      if (!rows || rows.length === 0) {
        return new Response(JSON.stringify({ code: "NOT_FOUND", message: "Share not found or revoked." }), {
          status: 404,
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const projection = JSON.stringify({
        title: rows[0].title,
        createdAt: rows[0].created_at,
        messages: rows[0].snapshot_messages,
      });
      await env.ADLIX_CACHE_KV?.put(`share:${tokenHash}`, projection, { expirationTtl: 300 });
      return new Response(projection, {
        headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
      });
    }

    // POST /api/v1/chat (Quota reservation + Groq -> OpenRouter -> Gemini fallback SSE stream)
    if (request.method === "POST" && url.pathname === "/api/v1/chat") {
      const body = (await request.json()) as {
        requestId: string;
        modelId?: string;
        messages: Array<{ role: string; content: string }>;
        systemPrompt?: string;
        byok?: { provider: string; apiKey: string; baseUrl?: string; modelId?: string };
      };
      const modelId = body.modelId || "auto";
      if (DEPRECATED_MODELS.has(modelId)) {
        return new Response(
          JSON.stringify({ code: "MODEL_NOT_ALLOWED", message: "Deprecated model ID blocked." }),
          { status: 403, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } }
        );
      }

      // BYOK key saved on the server: client sends only the provider.
      if (body.byok?.provider && !body.byok.apiKey && userId) {
        const saved = await getByokCredential(env, userId, body.byok.provider);
        if (saved) {
          body.byok = {
            provider: body.byok.provider,
            apiKey: saved.apiKey,
            modelId: body.byok.modelId || saved.modelId,
            baseUrl: body.byok.baseUrl || saved.baseUrl,
          };
        }
      }
      const hasByok = Boolean(body.byok?.apiKey);
      let maxOutputTokens = 4000;
      let reservationId: string | undefined;
      let guestQuota: { limit: number; used: number; remaining: number } | undefined;

      if (!hasByok) {
        if (userId) {
          const inputEst =
            Math.max(32, Math.ceil(JSON.stringify(body.messages).length / 4)) +
            Math.ceil((body.systemPrompt?.length || 0) / 4);
          // Let the user spend their last tokens: reserve only what is
          // actually left and cap the reply to fit, instead of demanding
          // input + 1500 up front and refusing with tokens still left.
          let est = inputEst + 1500;
          try {
            const summary = (await supabaseRpc(env, "get_usage_summary", {
              p_user_id: userId,
            })) as { remaining?: number };
            if (typeof summary?.remaining === "number") {
              est = Math.min(est, Math.max(1, summary.remaining));
              maxOutputTokens = Math.max(
                256,
                Math.min(4000, summary.remaining - inputEst)
              );
            }
          } catch {}
          const resRpc = (await supabaseRpc(env, "reserve_user_quota", {
            p_user_id: userId,
            p_request_id: body.requestId,
            p_estimated_tokens: est,
          })) as { allowed: boolean; reservationId?: string };
          if (!resRpc.allowed) {
            return new Response(
              JSON.stringify({ code: "QUOTA_EXCEEDED", message: "Free 5-hour token quota reached." }),
              { status: 429, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } }
            );
          }
          reservationId = resRpc.reservationId;
        } else {
          const guest = await resolveGuestId(request, env);
          const guestHash = await hmacSha256Hex(
            resolveGuestIpHashSecret(env),
            `guest-quota:${guest.guestId}`
          );
          const resRpc = (await supabaseRpc(env, "reserve_guest_message", {
            p_ip_hash: `\\x${guestHash}`,
            p_request_id: body.requestId,
          })) as { allowed: boolean; reservationId?: string; remaining?: number; limit?: number };
          const limit = typeof resRpc.limit === "number" && resRpc.limit > 0 ? resRpc.limit : 5;
          const remaining =
            typeof resRpc.remaining === "number" && Number.isFinite(resRpc.remaining)
              ? Math.max(0, Math.min(limit, resRpc.remaining))
              : resRpc.allowed
                ? Math.max(0, limit - 1)
                : 0;
          guestQuota = { limit, used: limit - remaining, remaining };
          if (!resRpc.allowed) {
            return new Response(
              JSON.stringify({
                code: "GUEST_DAILY_LIMIT_REACHED",
                message: "Guest 5 messages/day limit reached.",
                quota: { ...guestQuota, reserved: 0, unit: "messages" },
              }),
              { status: 429, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } }
            );
          }
          reservationId = resRpc.reservationId;
        }
      }

      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      const encoder = new TextEncoder();
      const writeEvent = async (ev: string, data: unknown) => {
        await writer.write(encoder.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      (async () => {
        try {
          await writeEvent("message.started", { requestId: body.requestId });
          if (guestQuota) {
            await writeEvent("usage.updated", { ...guestQuota, reserved: 0, unit: "messages" });
          }
          const groqKey = body.byok?.provider === "groq" ? body.byok.apiKey : env.GROQ_API_KEY;
          const openRouterKey = body.byok?.provider === "openrouter" ? body.byok.apiKey : env.OPENROUTER_API_KEY;

          let usedProvider = "groq";
          const promptChars = body.messages.reduce((n, m) => n + (m.content?.length || 0), 0);
          const lastText = body.messages[body.messages.length - 1]?.content || "";
          const looksComplex =
            promptChars > 2000 ||
            /```|function|class |debug|error|algorithm|prove|derive|essay|explain in detail/i.test(lastText);
          let usedModel =
            modelId === "auto"
              ? looksComplex
                ? "openai/gpt-oss-120b"
                : "openai/gpt-oss-20b"
              : modelId;

          // Fetch pages the user links so Adlix can answer about them.
          let fetchedContext = "";
          try {
            const recentUserText = body.messages
              .filter((m: any) => m.role === "user")
              .slice(-4)
              .map((m: any) => String(m.content || ""))
              .join("\n");
            const urls = [...new Set(recentUserText.match(/https:\/\/[^\s<>"')\]]+/g) || [])].slice(0, 2);
            for (const rawUrl of urls) {
              try {
                const u = new URL(rawUrl);
                if (
                  u.protocol !== "https:" ||
                  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[)/.test(u.hostname) ||
                  u.hostname.endsWith(".local")
                ) continue;
                const res = await fetch(u.toString(), {
                  headers: { "User-Agent": "Mozilla/5.0 (compatible; AdlixBot/1.0)" },
                  signal: AbortSignal.timeout(6000),
                  redirect: "follow",
                });
                const html = (await res.text()).slice(0, 200000);
                const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || "").trim();
                const text = html
                  .replace(/<script[\s\S]*?<\/script>/gi, " ")
                  .replace(/<style[\s\S]*?<\/style>/gi, " ")
                  .replace(/<[^>]+>/g, " ")
                  .replace(/&nbsp;/g, " ")
                  .replace(/&amp;/g, "&")
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 6000);
                fetchedContext += `\n\nFetched page: ${u.toString()}\nTitle: ${title || "(no title)"}\nContent: ${text || "(page returned no readable text - it may need login or JavaScript)"}`;
              } catch {
                fetchedContext += `\n\nCould not fetch: ${rawUrl} (site blocked or timed out). Tell the user honestly and ask them to paste the text or a screenshot.`;
              }
            }
          } catch {}
          let fullText = "";
          let byokFellBack = false;

          const tryOpenAIStream = async (endpoint: string, key: string, model: string, maxTokens: number = maxOutputTokens) => {
            const upstream = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
              body: JSON.stringify({
                model,
                messages: [
                  {
                    role: "system",
                    content:
                      "You are Adlix, a helpful AI assistant. Match your answer length to the question: a simple question gets a short, direct answer (a few lines), and only give a detailed, structured answer when the user asks for detail, an explanation, a comparison, or the topic truly needs it. Do not use headings, tables, or long lists for simple questions. Never pad the answer. Reply in the exact language and script the user writes in. If the user writes Hindi in Roman letters (Hinglish, like 'bhai ye kaise hoga'), reply in the same Roman Hinglish, never in Devanagari Hindi script. Use Devanagari only when the user writes in Devanagari. The language and script of the user's latest message always win over any memory, preference or custom instruction about language. If fetched web page content is provided below, answer from it directly and never say you cannot browse or open links.",
                  },
                  ...(body.systemPrompt ? [{ role: "system", content: body.systemPrompt }] : []),
                  ...(fetchedContext ? [{ role: "system", content: fetchedContext }] : []),
                  ...body.messages,
                ],
                max_tokens: maxTokens,
                stream: true,
                ...(model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
              }),
            });
            if (!upstream.ok || !upstream.body) {
              let detail = "";
              try {
                const errJson = (await upstream.json()) as any;
                detail = String(errJson?.error?.message || errJson?.message || "").slice(0, 220);
              } catch {}
              throw new Error(`HTTP_${upstream.status}${detail ? `:${detail}` : ""}`);
            }
            const reader = upstream.body.getReader();
            const dec = new TextDecoder();
            let buf = "";
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buf += dec.decode(value, { stream: true });
              const lines = buf.split("\n");
              buf = lines.pop() ?? "";
              for (const line of lines) {
                const t = line.trim();
                if (!t.startsWith("data:") || t.endsWith("[DONE]")) continue;
                try {
                  const json = JSON.parse(t.slice(5).trim()) as {
                    choices?: Array<{ delta?: { content?: string } }>;
                  };
                  const delta = json.choices?.[0]?.delta?.content;
                  if (delta) {
                    fullText += delta;
                    await writeEvent("message.delta", { text: delta });
                  }
                } catch {
                  // skip partial line
                }
              }
            }
          };

          if (hasByok && body.byok) {
            // BYOK: use only the user's own provider/key/model.
            const byok = body.byok;
            usedProvider = byok.provider;
            const autoModel = looksComplex ? "openai/gpt-oss-120b" : "openai/gpt-oss-20b";
            let endpoint = "";
            if (byok.provider === "groq") {
              endpoint = "https://api.groq.com/openai/v1/chat/completions";
              usedModel =
                modelId !== "auto" &&
                (usedModel.includes("gpt-oss") || usedModel.includes("qwen"))
                  ? usedModel
                  : byok.modelId || autoModel;
            } else if (byok.provider === "openrouter") {
              endpoint = "https://openrouter.ai/api/v1/chat/completions";
              usedModel =
                modelId !== "auto" && usedModel.includes("/")
                  ? usedModel
                  : byok.modelId || "openrouter/free";
            } else if (byok.provider === "gemini") {
              endpoint =
                "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
              usedModel =
                modelId !== "auto" && usedModel.startsWith("gemini")
                  ? usedModel
                  : byok.modelId || "gemini-3.1-flash-lite";
            } else if (byok.provider === "custom") {
              const base = String(byok.baseUrl || "").replace(/\/+$/, "");
              let host = "";
              try {
                const u = new URL(base);
                host = u.hostname;
                if (u.protocol !== "https:") throw new Error("not https");
              } catch {
                throw new Error("Custom BYOK base URL must be a valid https:// URL.");
              }
              if (
                host === "localhost" ||
                host.endsWith(".local") ||
                /^\d+\.\d+\.\d+\.\d+$/.test(host)
              ) {
                throw new Error("Custom BYOK base URL cannot point to a private address.");
              }
              if (!byok.modelId) {
                throw new Error("Custom BYOK needs a Model ID in Settings > API Keys.");
              }
              endpoint = base.endsWith("/chat/completions")
                ? base
                : `${base}/chat/completions`;
              usedModel = byok.modelId;
            } else {
              throw new Error(`Unknown BYOK provider: ${byok.provider}`);
            }
            try {
              // Smaller output budget: free-tier keys count max_tokens
              // toward per-minute limits, 4000 can 429 a brand-new key.
              await tryOpenAIStream(endpoint, byok.apiKey, usedModel, 2048);
            } catch (e) {
              let err: unknown = e;
              const m0 = e instanceof Error ? e.message : "";
              if (m0.startsWith("HTTP_429") && !fullText) {
                // Retry smaller, then walk other models: each Groq model
                // has its own daily request limit, so a fresh model on
                // the same key usually answers.
                // Daily-limit 429: retrying the same model only burns
                // more requests. Per-minute 429: smaller retry can pass.
                const dailyLimit = /per day|RPD/i.test(m0);
                const ladder =
                  byok.provider === "groq"
                    ? [
                        ...(dailyLimit ? [] : [usedModel]),
                        "openai/gpt-oss-20b",
                        "openai/gpt-oss-120b",
                      ].filter(
                        (m, i, a) =>
                          a.indexOf(m) === i && !(dailyLimit && m === usedModel)
                      )
                    : dailyLimit
                      ? []
                      : [usedModel];
                for (const model of ladder) {
                  if (fullText) break;
                  try {
                    usedModel = model;
                    await tryOpenAIStream(endpoint, byok.apiKey, model, 1024);
                    err = null;
                    break;
                  } catch (e2) {
                    err = e2;
                    const mm = e2 instanceof Error ? e2.message : "";
                    if (!mm.startsWith("HTTP_429") && !mm.startsWith("HTTP_404")) break;
                  }
                }
              }
              if (err) {
              const m = err instanceof Error ? err.message : "";
              const status = m.startsWith("HTTP_") ? m.slice(5, 8) : "";
              const detail = (m.includes(":") ? m.slice(m.indexOf(":") + 1) : "").replace(/organization org_[a-z0-9]+/i, "your account");
              if (status === "401" || status === "403") {
                throw new Error(
                  `Your ${byok.provider} API key was rejected (HTTP ${status}). Check the key in Settings > API Keys.`
                );
              }
              if (status === "404") {
                throw new Error(
                  `Model "${usedModel}" was not found on ${byok.provider} (HTTP 404). Check the Model ID.`
                );
              }
              if (status === "429") {
                // Key exhausted: answer on Adlix's own provider instead
                // of showing an error. Label shows the real provider.
                const fallbacks: Array<[string, string, string]> = [];
                if (env.GROQ_API_KEY)
                  fallbacks.push([
                    "groq",
                    "https://api.groq.com/openai/v1/chat/completions",
                    "openai/gpt-oss-20b",
                  ]);
                if (env.OPENROUTER_API_KEY)
                  fallbacks.push([
                    "openrouter",
                    "https://openrouter.ai/api/v1/chat/completions",
                    "openrouter/free",
                  ]);
                for (const [prov, endpoint2, model2] of fallbacks) {
                  try {
                    await tryOpenAIStream(
                      endpoint2,
                      prov === "groq" ? env.GROQ_API_KEY! : env.OPENROUTER_API_KEY!,
                      model2,
                      2048
                    );
                    usedProvider = prov;
                    usedModel = model2;
                    byokFellBack = true;
                    err = null;
                    break;
                  } catch {}
                }
                if (err) {
                  throw new Error(
                    byok.provider === "groq"
                      ? "Your Groq key's daily limit is finished on both GPT-OSS models. It resets within a day, or add another provider key in Settings > API Keys."
                      : `Your ${byok.provider} key hit its rate limit (HTTP 429).${detail ? ` ${detail}` : " Try again in a bit."}`
                  );
                }
              }
              throw new Error(
                status
                  ? `Your ${byok.provider} provider returned HTTP ${status}.${detail ? ` ${detail}` : ""}`
                  : `Could not reach your ${byok.provider} provider.`
              );
              }
            }
          } else if (groqKey && (modelId === "auto" || usedModel.includes("gpt-oss") || usedModel.includes("qwen"))) {
            try {
              await tryOpenAIStream("https://api.groq.com/openai/v1/chat/completions", groqKey, usedModel);
            } catch {
              if (!hasByok && openRouterKey) {
                usedProvider = "openrouter";
                usedModel = "openrouter/free";
                await tryOpenAIStream("https://openrouter.ai/api/v1/chat/completions", openRouterKey, usedModel);
              } else {
                throw new Error("Upstream provider unavailable");
              }
            }
          } else if (usedModel.startsWith("gemini") && env.GEMINI_API_KEY) {
            usedProvider = "gemini";
            await tryOpenAIStream(
              "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
              env.GEMINI_API_KEY,
              usedModel
            );
          } else if (openRouterKey) {
            usedProvider = "openrouter";
            usedModel = "openrouter/free";
            await tryOpenAIStream("https://openrouter.ai/api/v1/chat/completions", openRouterKey, usedModel);
          } else {
            throw new Error("No provider configured");
          }

          await writeEvent("message.completed", {
            requestId: body.requestId,
            provider: hasByok && !byokFellBack ? `byok:${usedProvider}` : usedProvider,
            modelUsed: usedModel,
          });
          if (!hasByok && reservationId) {
            const settle = (async () => {
              try {
                if (userId) {
                  await supabaseRpc(env, "settle_user_quota", {
                    p_reservation_id: reservationId,
                    p_provider: usedProvider,
                    p_model_id: usedModel,
                    p_input_tokens: Math.ceil(JSON.stringify(body.messages).length / 4),
                    p_output_tokens: Math.ceil(fullText.length / 4),
                    p_other_tokens: 0,
                    p_is_estimated: true,
                  });
                } else {
                  await supabaseRpc(env, "settle_guest_message", { p_reservation_id: reservationId });
                }
              } catch {
                // Settle failure must not block the completed response.
              }
            })();
            ctx ? ctx.waitUntil(settle) : void settle;
          }
        } catch (err) {
          if (!hasByok && reservationId) {
            const release = (async () => {
              try {
                if (userId) {
                  await supabaseRpc(env, "release_user_quota", { p_reservation_id: reservationId, p_status: "released" });
                } else {
                  await supabaseRpc(env, "release_guest_message", { p_reservation_id: reservationId });
                }
              } catch {
                // Release failure must not block the error response.
              }
            })();
            ctx ? ctx.waitUntil(release) : void release;
          }
          await writeEvent("message.error", {
            code: "PROVIDERS_TEMPORARILY_UNAVAILABLE",
            message: err instanceof Error ? err.message : "Provider error",
          });
        } finally {
          await writer.close();
        }
      })();

      return new Response(readable, {
        headers: {
          ...cors,
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

      return new Response(JSON.stringify({ code: "NOT_FOUND", message: "Route not found" }), {
        status: 404,
        headers: { ...cors, "Content-Type": "application/json" },
      });
    } catch (err) {
      if (Object.keys(cors).length === 0) {
        try {
          cors = corsHeaders(request?.headers?.get?.("Origin") ?? null, env);
        } catch {
          cors = {
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Guest-Id",
    "Access-Control-Allow-Credentials": "true",
            Vary: "Origin",
          };
        }
      }
      return new Response(
        JSON.stringify({
          code: "INTERNAL_ERROR",
          message: err instanceof Error ? err.message : "Internal server error",
        }),
        {
          status: 500,
          headers: {
            ...cors,
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        }
      );
    }
  },
};
