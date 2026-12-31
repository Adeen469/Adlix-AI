import crypto from "node:crypto";
import { ADLIX_CONFIG } from "../../shared/config";
import type { ChatRequest, UsageSummary } from "../../shared/contracts";

export function normalizeIpAddress(rawIp: string): string {
  const trimmed = rawIp.split(",")[0]?.trim() || "127.0.0.1";
  // Group IPv6 to /64 prefix when applicable
  if (trimmed.includes(":") && !trimmed.includes(".")) {
    const parts = trimmed.split(":").slice(0, 4);
    return `${parts.join(":")}::/64`;
  }
  return trimmed;
}

export function hashGuestIp(rawIp: string, secret: string): string {
  const normalized = normalizeIpAddress(rawIp);
  return crypto.createHmac("sha256", secret).update(normalized).digest("hex");
}

export function estimateInputTokens(req: ChatRequest): number {
  let chars = (req.systemPrompt ?? "").length;
  for (const msg of req.messages) {
    chars += msg.content.length + 16;
    if (msg.attachments) {
      for (const att of msg.attachments) {
        chars += (att.extractedText?.length ?? 0) + (att.dataUrl ? 1200 : 0);
      }
    }
  }
  return Math.max(16, Math.ceil(chars / 4));
}

export function getUtcDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getUtcEndOfDayIso(now = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
  return next.toISOString();
}

interface ReservationRecord {
  id: string;
  scope: "guest" | "user";
  actorKey: string;
  requestId: string;
  reservedTokens: number;
  status: "reserved" | "settled" | "released" | "uncertain";
  createdAtMs: number;
}

interface UsageEventRecord {
  reservationId: string;
  userId: string;
  provider: string;
  modelId: string;
  totalTokens: number;
  isEstimated: boolean;
  createdAtMs: number;
}

/**
 * Atomic in-process parity quota ledger matching the Supabase Postgres RPC semantics.
 * Used in unit tests and local dev when SUPABASE_SERVICE_ROLE_KEY is not configured.
 */
export class AtomicParityQuotaLedger {
  private reservations = new Map<string, ReservationRecord>();
  private byActorRequest = new Map<string, string>();
  private usageEvents: UsageEventRecord[] = [];
  private guestDailyCounts = new Map<string, { used: number; reserved: number }>();
  private searchMonthlyCounts = new Map<string, number>();
  private providerDailyUsage = new Map<string, { requests: number; tokens: number }>();
  private locks = new Map<string, Promise<void>>();

  private async withActorLock<T>(actorKey: string, fn: () => T | Promise<T>): Promise<T> {
    const prev = this.locks.get(actorKey) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    this.locks.set(actorKey, prev.then(() => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async reserveGuestMessage(
    ipHash: string,
    requestId: string,
    nowMs = Date.now()
  ): Promise<{ allowed: boolean; idempotent: boolean; reservationId?: string; remaining: number }> {
    return this.withActorLock(`guest:${ipHash}`, () => {
      const day = getUtcDayKey(new Date(nowMs));
      const dedupeKey = `guest:${ipHash}:${requestId}`;
      const existingId = this.byActorRequest.get(dedupeKey);
      const limit = ADLIX_CONFIG.quota.guestDailyMessageLimit;

      const bucketKey = `${ipHash}:${day}`;
      const bucket = this.guestDailyCounts.get(bucketKey) ?? { used: 0, reserved: 0 };

      if (existingId) {
        const existing = this.reservations.get(existingId)!;
        const remaining = Math.max(0, limit - bucket.used - bucket.reserved);
        return {
          allowed: existing.status === "reserved" || existing.status === "settled",
          idempotent: true,
          reservationId: existing.id,
          remaining,
        };
      }

      if (bucket.used + bucket.reserved >= limit) {
        return { allowed: false, idempotent: false, remaining: 0 };
      }

      bucket.reserved += 1;
      this.guestDailyCounts.set(bucketKey, bucket);

      const id = crypto.randomUUID();
      this.reservations.set(id, {
        id,
        scope: "guest",
        actorKey: bucketKey,
        requestId,
        reservedTokens: 1,
        status: "reserved",
        createdAtMs: nowMs,
      });
      this.byActorRequest.set(dedupeKey, id);

      return {
        allowed: true,
        idempotent: false,
        reservationId: id,
        remaining: Math.max(0, limit - bucket.used - bucket.reserved),
      };
    });
  }

  async settleGuestMessage(reservationId: string): Promise<void> {
    const res = this.reservations.get(reservationId);
    if (!res || res.scope !== "guest" || res.status === "settled") return;

    await this.withActorLock(res.actorKey, () => {
      if (res.status !== "reserved") return;
      res.status = "settled";
      const bucket = this.guestDailyCounts.get(res.actorKey);
      if (bucket) {
        bucket.reserved = Math.max(0, bucket.reserved - 1);
        bucket.used += 1;
      }
    });
  }

  async releaseGuestMessage(
    reservationId: string,
    outcome: "released" | "uncertain" = "released"
  ): Promise<void> {
    const res = this.reservations.get(reservationId);
    if (!res || res.scope !== "guest" || res.status !== "reserved") return;

    await this.withActorLock(res.actorKey, () => {
      if (res.status !== "reserved") return;
      res.status = outcome;
      const bucket = this.guestDailyCounts.get(res.actorKey);
      if (bucket && outcome === "released") {
        bucket.reserved = Math.max(0, bucket.reserved - 1);
      }
    });
  }

  async reserveUserQuota(
    userId: string,
    requestId: string,
    estimatedTokens: number,
    nowMs = Date.now()
  ): Promise<{ allowed: boolean; idempotent: boolean; reservationId?: string; remaining: number }> {
    return this.withActorLock(`user:${userId}`, () => {
      const dedupeKey = `user:${userId}:${requestId}`;
      const existingId = this.byActorRequest.get(dedupeKey);
      const summary = this.computeUserSummarySync(userId, nowMs);

      if (existingId) {
        const existing = this.reservations.get(existingId)!;
        return {
          allowed: existing.status === "reserved" || existing.status === "settled",
          idempotent: true,
          reservationId: existing.id,
          remaining: summary.remaining,
        };
      }

      if (summary.remaining < estimatedTokens || summary.remaining <= 0) {
        return { allowed: false, idempotent: false, remaining: summary.remaining };
      }

      const id = crypto.randomUUID();
      this.reservations.set(id, {
        id,
        scope: "user",
        actorKey: userId,
        requestId,
        reservedTokens: estimatedTokens,
        status: "reserved",
        createdAtMs: nowMs,
      });
      this.byActorRequest.set(dedupeKey, id);

      return {
        allowed: true,
        idempotent: false,
        reservationId: id,
        remaining: Math.max(0, summary.remaining - estimatedTokens),
      };
    });
  }

  async settleUserQuota(
    reservationId: string,
    provider: string,
    modelId: string,
    actualTotalTokens: number,
    isEstimated: boolean,
    nowMs = Date.now()
  ): Promise<void> {
    const res = this.reservations.get(reservationId);
    if (!res || res.scope !== "user" || res.status === "settled") return;

    await this.withActorLock(`user:${res.actorKey}`, () => {
      if (res.status === "settled") return;
      res.status = "settled";
      this.usageEvents.push({
        reservationId,
        userId: res.actorKey,
        provider,
        modelId,
        totalTokens: Math.max(0, actualTotalTokens),
        isEstimated,
        createdAtMs: nowMs,
      });
    });
  }

  async releaseUserQuota(
    reservationId: string,
    outcome: "released" | "uncertain" = "released"
  ): Promise<void> {
    const res = this.reservations.get(reservationId);
    if (!res || res.scope !== "user" || res.status !== "reserved") return;

    await this.withActorLock(`user:${res.actorKey}`, () => {
      if (res.status === "reserved") {
        res.status = outcome;
      }
    });
  }

  private computeUserSummarySync(userId: string, nowMs = Date.now()) {
    const windowMs = ADLIX_CONFIG.quota.freeWindowSeconds * 1000;
    const cutoff = nowMs - windowMs;
    const limit = ADLIX_CONFIG.quota.freeTokenLimit;

    let used = 0;
    let oldestTs = nowMs;
    for (const ev of this.usageEvents) {
      if (ev.userId === userId && ev.createdAtMs >= cutoff) {
        used += ev.totalTokens;
        if (ev.createdAtMs < oldestTs) oldestTs = ev.createdAtMs;
      }
    }

    let reserved = 0;
    for (const res of this.reservations.values()) {
      if (
        res.scope === "user" &&
        res.actorKey === userId &&
        (res.status === "reserved" || res.status === "uncertain") &&
        res.createdAtMs >= cutoff
      ) {
        reserved += res.reservedTokens;
      }
    }

    return {
      limit,
      used,
      reserved,
      remaining: Math.max(0, limit - used - reserved),
      windowEndsAt: new Date((used > 0 ? oldestTs : nowMs) + windowMs).toISOString(),
    };
  }

  reserveSearchCredit(now = new Date()): { allowed: boolean; monthlyUsed: number; remaining: number } {
    const monthKey = now.toISOString().slice(0, 7);
    const used = this.searchMonthlyCounts.get(monthKey) ?? 0;
    const ceiling = ADLIX_CONFIG.tavily.monthlySafetyCeiling;
    if (used >= ceiling) {
      return { allowed: false, monthlyUsed: used, remaining: 0 };
    }
    this.searchMonthlyCounts.set(monthKey, used + 1);
    return {
      allowed: true,
      monthlyUsed: used + 1,
      remaining: Math.max(0, ceiling - (used + 1)),
    };
  }

  releaseSearchCredit(now = new Date()): void {
    const monthKey = now.toISOString().slice(0, 7);
    const used = this.searchMonthlyCounts.get(monthKey) ?? 0;
    if (used > 0) {
      this.searchMonthlyCounts.set(monthKey, used - 1);
    }
  }

  recordProviderUsage(provider: "groq" | "openrouter" | "gemini", tokens: number, now = new Date()): void {
    const day = getUtcDayKey(now);
    const key = `${provider}:${day}`;
    const entry = this.providerDailyUsage.get(key) ?? { requests: 0, tokens: 0 };
    entry.requests += 1;
    entry.tokens += Math.max(0, tokens);
    this.providerDailyUsage.set(key, entry);
  }

  isProviderWithinDailyBudget(provider: "groq" | "openrouter" | "gemini", now = new Date()): boolean {
    const day = getUtcDayKey(now);
    const entry = this.providerDailyUsage.get(`${provider}:${day}`) ?? { requests: 0, tokens: 0 };
    const cap = ADLIX_CONFIG.providerDailyCaps[provider];
    return entry.requests < cap.requests && entry.tokens < cap.tokens;
  }

  getUsageSummary(
    actor: { type: "guest"; ipHash: string } | { type: "user"; userId: string },
    nowMs = Date.now()
  ): UsageSummary {
    const monthKey = new Date(nowMs).toISOString().slice(0, 7);
    const searchUsed = this.searchMonthlyCounts.get(monthKey) ?? 0;
    const searchCeiling = ADLIX_CONFIG.tavily.monthlySafetyCeiling;

    if (actor.type === "guest") {
      const day = getUtcDayKey(new Date(nowMs));
      const bucket = this.guestDailyCounts.get(`${actor.ipHash}:${day}`) ?? { used: 0, reserved: 0 };
      const limit = ADLIX_CONFIG.quota.guestDailyMessageLimit;
      return {
        plan: "guest",
        quota: {
          limit,
          used: bucket.used,
          reserved: bucket.reserved,
          remaining: Math.max(0, limit - bucket.used - bucket.reserved),
          unit: "messages",
          windowEndsAt: getUtcEndOfDayIso(new Date(nowMs)),
        },
        search: {
          monthlyUsed: searchUsed,
          monthlyCeiling: searchCeiling,
          remaining: Math.max(0, searchCeiling - searchUsed),
        },
        accuracy: "server-enforced",
      };
    }

    const userSummary = this.computeUserSummarySync(actor.userId, nowMs);
    return {
      plan: "free",
      quota: {
        ...userSummary,
        unit: "tokens",
      },
      search: {
        monthlyUsed: searchUsed,
        monthlyCeiling: searchCeiling,
        remaining: Math.max(0, searchCeiling - searchUsed),
      },
      accuracy: "provider-reported",
    };
  }
}

export const parityQuotaLedger = new AtomicParityQuotaLedger();
