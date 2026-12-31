import "dotenv/config";
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import next from "next";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  AttachmentInitSchema,
  ChatRequestSchema,
  SearchRequestSchema,
  ShareCreateSchema,
} from "./src/shared/contracts";
import { ADLIX_CONFIG } from "./src/shared/config";
import { getVisibleModelsForTier, isModelAllowedForCaller } from "./src/server/models/registry";
import {
  estimateInputTokens,
  hashGuestIp,
  parityQuotaLedger,
} from "./src/server/quota/engine";
import { ProviderRouteError, routeChatGeneration } from "./src/server/ai/router";
import { buildUntrustedSearchContext, executeTavilySearch, SearchServiceError } from "./src/server/search/tavily";
import { localShareStore } from "./src/server/share/store";
import { localAttachmentStore } from "./src/server/attachments/store";
import { validateAttachmentMagicBytes } from "./src/server/security/ssrf";

const PORT = Number(process.env.PORT ?? 3000);
const IS_PROD = process.env.NODE_ENV === "production";
const GUEST_SECRET = process.env.GUEST_IP_HASH_SECRET || crypto.randomBytes(32).toString("hex");

function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function getSupabasePublic(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function resolveCallerIdentity(req: express.Request): Promise<{
  authenticated: boolean;
  userId?: string;
  ipHash: string;
}> {
  const rawIp =
    (req.headers["cf-connecting-ip"] as string) ||
    req.ip ||
    req.socket.remoteAddress ||
    "127.0.0.1";
  const ipHash = hashGuestIp(rawIp, GUEST_SECRET);

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    const sb = getSupabaseAdmin() || getSupabasePublic();
    if (sb && token) {
      const { data, error } = await sb.auth.getUser(token);
      if (!error && data.user?.id) {
        return { authenticated: true, userId: data.user.id, ipHash };
      }
    }
  }

  return { authenticated: false, ipHash };
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "8mb" }));

  // Private API routes must never be cached
  app.use("/api/v1", (req, res, nextFn) => {
    if (!req.path.startsWith("/share/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    nextFn();
  });

  app.get("/api/v1/health", (_req, res) => {
    res.json({ ok: true, service: "adlix-api", timestamp: new Date().toISOString() });
  });

  // GET /api/v1/models
  app.get("/api/v1/models", async (req, res) => {
    const identity = await resolveCallerIdentity(req);
    const tier = identity.authenticated ? "free" : "guest";
    res.setHeader("Cache-Control", "private, max-age=60");
    res.json({
      tier,
      models: getVisibleModelsForTier(tier),
      providersConfigured: {
        groq: Boolean(process.env.GROQ_API_KEY?.trim()),
        openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
        gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
        tavily: Boolean(process.env.TAVILY_API_KEY?.trim()),
        supabase: Boolean(
          (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) &&
            (process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
        ),
      },
    });
  });

  // GET /api/v1/usage
  app.get("/api/v1/usage", async (req, res) => {
    const identity = await resolveCallerIdentity(req);
    const sb = getSupabaseAdmin();

    if (identity.authenticated && identity.userId && sb) {
      const { data, error } = await sb.rpc("get_usage_summary", {
        p_user_id: identity.userId,
      });
      if (!error && data) {
        res.json({
          plan: "free",
          quota: {
            limit: data.limit,
            used: data.used,
            reserved: data.reserved,
            remaining: data.remaining,
            unit: "tokens",
            windowEndsAt: data.windowEndsAt,
          },
          search: parityQuotaLedger.getUsageSummary({
            type: "user",
            userId: identity.userId,
          }).search,
          accuracy: "provider-reported",
        });
        return;
      }
    }

    const summary = identity.authenticated && identity.userId
      ? parityQuotaLedger.getUsageSummary({ type: "user", userId: identity.userId })
      : parityQuotaLedger.getUsageSummary({ type: "guest", ipHash: identity.ipHash });

    res.json(summary);
  });

  // POST /api/v1/search (Tavily Basic Search)
  app.post("/api/v1/search", async (req, res) => {
    const parsed = SearchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid search query." });
      return;
    }

    try {
      const sources = await executeTavilySearch(parsed.data.query, parsed.data.topic);
      res.json({ sources });
    } catch (err) {
      if (err instanceof SearchServiceError) {
        res.status(err.status).json({ code: err.code, message: err.message });
        return;
      }
      res.status(503).json({ code: "SEARCH_UNAVAILABLE", message: "Web search failed." });
    }
  });

  // POST /api/v1/chat (SSE Streaming + Atomic Reservation & Settlement)
  app.post("/api/v1/chat", async (req, res) => {
    const parsed = ChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: "VALIDATION_ERROR",
        message: "Invalid chat request payload.",
      });
      return;
    }

    const chatReq = parsed.data;
    const identity = await resolveCallerIdentity(req);
    const hasByok = Boolean(chatReq.byok?.apiKey);
    const tier = hasByok ? "byok" : identity.authenticated ? "free" : "guest";

    // Entitlement & allowlist check before reserving quota
    const modelCheck = isModelAllowedForCaller(chatReq.modelId, tier, hasByok);
    if (!modelCheck.allowed) {
      res.status(403).json({
        code: "MODEL_NOT_ALLOWED",
        message: modelCheck.reason ?? "Model not allowed.",
      });
      return;
    }

    const estimatedInput = estimateInputTokens(chatReq);
    if (estimatedInput > ADLIX_CONFIG.quota.maxInputTokensPerRequest) {
      res.status(413).json({
        code: "REQUEST_TOO_LARGE",
        message: `Input exceeds ${ADLIX_CONFIG.quota.maxInputTokensPerRequest} estimated token budget.`,
      });
      return;
    }

    // Atomic quota reservation when using server-managed credentials
    const sb = getSupabaseAdmin();
    let reservationId: string | undefined;
    let usedSupabaseRpc = false;

    if (!hasByok) {
      if (identity.authenticated && identity.userId) {
        const reserveTokens = estimatedInput + Math.min(chatReq.maxOutputTokens ?? 1500, ADLIX_CONFIG.quota.maxOutputTokensPerRequest);
        if (sb) {
          const { data, error } = await sb.rpc("reserve_user_quota", {
            p_user_id: identity.userId,
            p_request_id: chatReq.requestId,
            p_estimated_tokens: reserveTokens,
          });
          if (!error && data) {
            usedSupabaseRpc = true;
            if (!data.allowed) {
              res.status(429).json({
                code: "QUOTA_EXCEEDED",
                message: "Free 5-hour token quota reached. Wait for window reset or attach a BYOK key in Settings.",
              });
              return;
            }
            reservationId = data.reservationId;
          }
        }

        if (!usedSupabaseRpc) {
          const localRes = await parityQuotaLedger.reserveUserQuota(
            identity.userId,
            chatReq.requestId,
            reserveTokens
          );
          if (!localRes.allowed) {
            res.status(429).json({
              code: "QUOTA_EXCEEDED",
              message: "Free 5-hour token quota reached. Wait for window reset or attach a BYOK key in Settings.",
            });
            return;
          }
          reservationId = localRes.reservationId;
        }
      } else {
        // Guest IP-hash quota (5 AI turns / UTC day)
        const ipBuf = Buffer.from(identity.ipHash, "hex");
        if (sb) {
          const { data, error } = await sb.rpc("reserve_guest_message", {
            p_ip_hash: `\\x${identity.ipHash}`,
            p_request_id: chatReq.requestId,
          });
          if (!error && data) {
            usedSupabaseRpc = true;
            if (!data.allowed) {
              res.status(429).json({
                code: "GUEST_DAILY_LIMIT_REACHED",
                message: "Guest daily limit (5 messages/day) reached. Sign in for 25,000 tokens per 5 hours or use your own API key.",
              });
              return;
            }
            reservationId = data.reservationId;
          }
        }

        if (!usedSupabaseRpc && ipBuf.length > 0) {
          const localRes = await parityQuotaLedger.reserveGuestMessage(
            identity.ipHash,
            chatReq.requestId
          );
          if (!localRes.allowed) {
            res.status(429).json({
              code: "GUEST_DAILY_LIMIT_REACHED",
              message: "Guest daily limit (5 messages/day) reached. Sign in for 25,000 tokens per 5 hours or use your own API key.",
            });
            return;
          }
          reservationId = localRes.reservationId;
        }
      }
    }

    // Configure SSE headers
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-transform");
    res.setHeader("Connection", "keep-alive");

    const sendEvent = (eventName: string, data: unknown) => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const controller = new AbortController();
    let clientDisconnected = false;
    req.on("close", () => {
      clientDisconnected = true;
      controller.abort();
    });

    sendEvent("message.started", { requestId: chatReq.requestId });

    let searchContext = "";
    if (chatReq.webSearch) {
      const latestUserMsg = [...chatReq.messages].reverse().find((m) => m.role === "user");
      if (latestUserMsg?.content.trim()) {
        try {
          const sources = await executeTavilySearch(latestUserMsg.content.trim(), "general", controller.signal);
          searchContext = buildUntrustedSearchContext(sources);
          sendEvent("source.list", { sources });
        } catch (searchErr) {
          const errCode = searchErr instanceof SearchServiceError ? searchErr.code : "SEARCH_UNAVAILABLE";
          const errMsg = searchErr instanceof Error ? searchErr.message : "Web search unavailable.";
          sendEvent("search.error", { code: errCode, message: errMsg });
        }
      }
    }

    let providerAccepted = false;
    try {
      const result = await routeChatGeneration({
        req: chatReq,
        tier,
        searchContext,
        onDelta: (text) => {
          providerAccepted = true;
          sendEvent("message.delta", { text });
        },
        signal: controller.signal,
      });

      // Settle quota reservation
      if (!hasByok && reservationId) {
        if (identity.authenticated && identity.userId) {
          if (usedSupabaseRpc && sb) {
            await sb.rpc("settle_user_quota", {
              p_reservation_id: reservationId,
              p_provider: result.provider,
              p_model_id: result.modelUsed,
              p_input_tokens: result.inputTokens,
              p_output_tokens: result.outputTokens,
              p_other_tokens: result.otherBillableTokens,
              p_is_estimated: result.isEstimated,
            });
          } else {
            await parityQuotaLedger.settleUserQuota(
              reservationId,
              result.provider,
              result.modelUsed,
              result.inputTokens + result.outputTokens + result.otherBillableTokens,
              result.isEstimated
            );
          }
        } else {
          if (usedSupabaseRpc && sb) {
            await sb.rpc("settle_guest_message", { p_reservation_id: reservationId });
          } else {
            await parityQuotaLedger.settleGuestMessage(reservationId);
          }
        }
      }

      let usageSummary = identity.authenticated && identity.userId
        ? parityQuotaLedger.getUsageSummary({ type: "user", userId: identity.userId })
        : parityQuotaLedger.getUsageSummary({ type: "guest", ipHash: identity.ipHash });

      if (usedSupabaseRpc && sb && identity.authenticated && identity.userId) {
        const { data: sbUsage } = await sb.rpc("get_usage_summary", {
          p_user_id: identity.userId,
        });
        if (sbUsage) {
          usageSummary = {
            ...usageSummary,
            quota: {
              limit: sbUsage.limit,
              used: sbUsage.used,
              reserved: sbUsage.reserved,
              remaining: sbUsage.remaining,
              unit: "tokens",
              windowEndsAt: sbUsage.windowEndsAt,
            },
          };
        }
      }

      sendEvent("usage.updated", {
        ...usageSummary.quota,
        accuracy: result.isEstimated ? "estimated" : "provider-reported",
      });

      sendEvent("message.completed", {
        requestId: chatReq.requestId,
        provider: result.provider,
        modelUsed: result.modelUsed,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        isEstimated: result.isEstimated,
      });
    } catch (err) {
      // Release only if failure occurred prior to provider execution/client disconnect
      if (!hasByok && reservationId) {
        const outcome = clientDisconnected || providerAccepted ? "uncertain" : "released";
        if (identity.authenticated && identity.userId) {
          if (usedSupabaseRpc && sb) {
            await sb.rpc("release_user_quota", { p_reservation_id: reservationId, p_status: outcome });
          } else {
            await parityQuotaLedger.releaseUserQuota(reservationId, outcome);
          }
        } else if (outcome === "released") {
          if (usedSupabaseRpc && sb) {
            await sb.rpc("release_guest_message", { p_reservation_id: reservationId });
          } else {
            await parityQuotaLedger.releaseGuestMessage(reservationId, "released");
          }
        }
      }

      const code = err instanceof ProviderRouteError ? err.code : "INTERNAL_ERROR";
      const message =
        err instanceof Error ? err.message : "Failed to generate assistant response.";
      sendEvent("message.error", { code, message });
    } finally {
      res.end();
    }
  });

  // Attachment endpoints (Authenticated only)
  app.post("/api/v1/attachments/init", async (req, res) => {
    const identity = await resolveCallerIdentity(req);
    if (!identity.authenticated || !identity.userId) {
      res.status(401).json({ code: "AUTH_REQUIRED", message: "Sign in to upload cloud attachments." });
      return;
    }

    const parsed = AttachmentInitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid attachment metadata." });
      return;
    }

    const initRes = localAttachmentStore.init({
      userId: identity.userId,
      ...parsed.data,
    });

    if (!initRes.ok) {
      res.status(400).json({ code: initRes.code, message: initRes.message });
      return;
    }

    res.json({
      attachmentId: initRes.record.id,
      objectPath: initRes.record.objectPath,
      status: initRes.record.status,
    });
  });

  app.post("/api/v1/attachments/:id/finalize", async (req, res) => {
    const identity = await resolveCallerIdentity(req);
    if (!identity.authenticated || !identity.userId) {
      res.status(401).json({ code: "AUTH_REQUIRED", message: "Sign in required." });
      return;
    }

    const base64 = typeof req.body?.dataBase64 === "string" ? req.body.dataBase64 : "";
    const bytes = Buffer.from(base64, "base64");
    const result = localAttachmentStore.finalize(req.params.id, identity.userId, bytes);

    if (!result.ok) {
      res.status(400).json({ code: result.code, message: result.message });
      return;
    }

    res.json({ attachment: result.record });
  });

  app.get("/api/v1/attachments/:id", async (req, res) => {
    const identity = await resolveCallerIdentity(req);
    if (!identity.authenticated || !identity.userId) {
      res.status(401).json({ code: "AUTH_REQUIRED", message: "Sign in required." });
      return;
    }
    const record = localAttachmentStore.get(req.params.id, identity.userId);
    if (!record) {
      res.status(404).json({ code: "NOT_FOUND", message: "Attachment not found." });
      return;
    }
    res.json({ attachment: record });
  });

  app.delete("/api/v1/attachments/:id", async (req, res) => {
    const identity = await resolveCallerIdentity(req);
    if (!identity.authenticated || !identity.userId) {
      res.status(401).json({ code: "AUTH_REQUIRED", message: "Sign in required." });
      return;
    }
    const deleted = localAttachmentStore.remove(req.params.id, identity.userId);
    if (!deleted) {
      res.status(404).json({ code: "NOT_FOUND", message: "Attachment not found." });
      return;
    }
    res.json({ deleted: true });
  });

  // Validate attachment helper exported route check
  app.post("/api/v1/attachments/validate-local", (req, res) => {
    const { filename, mimeType, dataBase64 } = req.body ?? {};
    if (typeof filename !== "string" || typeof mimeType !== "string" || typeof dataBase64 !== "string") {
      res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid payload." });
      return;
    }
    const bytes = Buffer.from(dataBase64, "base64");
    const check = validateAttachmentMagicBytes(filename, mimeType, bytes);
    if (!check.valid) {
      res.status(400).json({ code: "ATTACHMENT_INVALID", message: check.reason });
      return;
    }
    res.json({ valid: true, detectedMime: check.detectedMime });
  });

  // Share snapshot endpoints
  app.post("/api/v1/share", async (req, res) => {
    const identity = await resolveCallerIdentity(req);
    const parsed = ShareCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid share payload." });
      return;
    }

    const actorId = identity.userId ?? `guest:${identity.ipHash}`;
    const sb = getSupabaseAdmin();

    if (identity.authenticated && identity.userId && sb) {
      const token = crypto.randomBytes(32).toString("base64url");
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      const { data, error } = await sb
        .from("shared_chats")
        .insert({
          token_hash: tokenHash,
          conversation_id: parsed.data.conversationId,
          user_id: identity.userId,
          title: parsed.data.title,
          snapshot_messages: parsed.data.messages,
        })
        .select("id, created_at")
        .single();

      if (!error && data) {
        res.json({ id: data.id, token, createdAt: data.created_at });
        return;
      }
    }

    const created = localShareStore.create({
      userId: actorId,
      conversationId: parsed.data.conversationId,
      title: parsed.data.title,
      messages: parsed.data.messages,
    });
    res.json(created);
  });

  app.get("/api/v1/share/:token", async (req, res) => {
    const rawToken = req.params.token;
    const sb = getSupabaseAdmin();
    if (sb) {
      const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const { data } = await sb
        .from("shared_chats")
        .select("title, created_at, snapshot_messages, is_active")
        .eq("token_hash", tokenHash)
        .eq("is_active", true)
        .maybeSingle();

      if (data) {
        res.setHeader("Cache-Control", "public, max-age=300");
        res.json({
          title: data.title,
          createdAt: data.created_at,
          messages: data.snapshot_messages,
        });
        return;
      }
    }

    const projection = localShareStore.getPublicProjection(rawToken);
    if (!projection) {
      res.status(404).json({ code: "NOT_FOUND", message: "Shared chat not found or revoked." });
      return;
    }

    res.setHeader("Cache-Control", "public, max-age=300");
    res.json(projection);
  });

  app.delete("/api/v1/share/:id", async (req, res) => {
    const identity = await resolveCallerIdentity(req);
    const actorId = identity.userId ?? `guest:${identity.ipHash}`;
    const sb = getSupabaseAdmin();
    if (identity.authenticated && identity.userId && sb) {
      const { error } = await sb
        .from("shared_chats")
        .update({ is_active: false })
        .eq("id", req.params.id)
        .eq("user_id", identity.userId);
      if (!error) {
        res.json({ revoked: true });
        return;
      }
    }

    const revoked = localShareStore.revoke(req.params.id, actorId);
    if (!revoked) {
      res.status(404).json({ code: "NOT_FOUND", message: "Share not found." });
      return;
    }
    res.json({ revoked: true });
  });

  // Serve Next.js static export (out/) in production or Next dev server in development
  if (IS_PROD) {
    const outDir = path.join(process.cwd(), "out");
    app.use(express.static(outDir, { extensions: ["html"] }));
    app.use((_req, res) => {
      res.sendFile(path.join(outDir, "index.html"));
    });
  } else {
    const nextApp = next({ dev: true, dir: process.cwd() });
    const handle = nextApp.getRequestHandler();
    await nextApp.prepare();
    app.use((req, res) => {
      return handle(req, res);
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Adlix server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start Adlix server:", err);
  process.exit(1);
});
