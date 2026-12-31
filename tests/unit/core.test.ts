import test from "node:test";
import assert from "node:assert/strict";
import {
  AtomicParityQuotaLedger,
  estimateInputTokens,
  hashGuestIp,
} from "../../src/server/quota/engine";
import { isModelAllowedForCaller } from "../../src/server/models/registry";
import {
  validateAttachmentMagicBytes,
  validateExternalEndpointUrl,
} from "../../src/server/security/ssrf";
import {
  extractExplicitMemoryCandidate,
  formatConversationMarkdown,
  resolveActiveBranch,
} from "../../src/lib/store/chatStore";
import type { ChatMessage, Conversation } from "../../src/lib/store/types";

test("guest daily quota enforces 5 messages/UTC day and supports idempotent retries", async () => {
  const ledger = new AtomicParityQuotaLedger();
  const ipHash = hashGuestIp("203.0.113.42", "test-secret");
  const now = Date.UTC(2026, 11, 31, 12, 0, 0);

  // Concurrent burst of 7 different requests: only 5 may succeed
  const results = await Promise.all(
    Array.from({ length: 7 }, (_, idx) =>
      ledger.reserveGuestMessage(ipHash, `req-${idx}`, now)
    )
  );
  const allowedCount = results.filter((r) => r.allowed).length;
  assert.equal(allowedCount, 5);

  // Idempotent retry of req-0 must succeed without consuming an extra slot
  const retry = await ledger.reserveGuestMessage(ipHash, "req-0", now);
  assert.equal(retry.allowed, true);
  assert.equal(retry.idempotent, true);

  // Release req-1 and verify 1 slot reopens
  await ledger.releaseGuestMessage(results[1].reservationId!, "released");
  const afterRelease = await ledger.reserveGuestMessage(ipHash, "req-reopened", now);
  assert.equal(afterRelease.allowed, true);
});

test("signed-in free quota enforces 25,000 rolling 5h token cap under concurrency", async () => {
  const ledger = new AtomicParityQuotaLedger();
  const userId = "user-123";
  const t0 = Date.UTC(2026, 11, 31, 10, 0, 0);

  // 4 concurrent requests reserving 8,000 each -> max 3 (24,000) can fit under 25,000
  const burst = await Promise.all(
    [1, 2, 3, 4].map((i) => ledger.reserveUserQuota(userId, `u-req-${i}`, 8000, t0))
  );
  assert.equal(burst.filter((b) => b.allowed).length, 3);

  // Settle one reservation with actual 2,000 tokens -> frees 6,000 tokens
  const firstAllowed = burst.find((b) => b.allowed)!;
  await ledger.settleUserQuota(firstAllowed.reservationId!, "groq", "openai/gpt-oss-20b", 2000, false, t0);

  const summary = ledger.getUsageSummary({ type: "user", userId }, t0);
  assert.equal(summary.quota.used, 2000);
  assert.equal(summary.quota.reserved, 16000);
  assert.equal(summary.quota.remaining, 7000);

  // 5 hours + 1 second later, window rolls over completely
  const tLater = t0 + 18001 * 1000;
  const laterSummary = ledger.getUsageSummary({ type: "user", userId }, tLater);
  assert.equal(laterSummary.quota.remaining, 25000);
});

test("model allowlist blocks deprecated IDs, restricts large models to signed-in users, and permits BYOK", () => {
  assert.equal(isModelAllowedForCaller("llama-3.3-70b-versatile", "free", false).allowed, false);
  assert.equal(isModelAllowedForCaller("gemini-1.5-flash", "free", false).allowed, false);

  assert.equal(isModelAllowedForCaller("openai/gpt-oss-20b", "guest", false).allowed, true);
  assert.equal(isModelAllowedForCaller("openai/gpt-oss-120b", "guest", false).allowed, false);
  assert.equal(isModelAllowedForCaller("openai/gpt-oss-120b", "free", false).allowed, true);
  assert.equal(isModelAllowedForCaller("qwen/qwen3.8-27b", "free", false).allowed, true);
  assert.equal(isModelAllowedForCaller("custom-org/my-model", "guest", true).allowed, true);
});

test("SSRF validator blocks localhost, private IPv4/IPv6, metadata endpoints, and http", () => {
  assert.equal(validateExternalEndpointUrl("http://api.openai.com/v1").valid, false);
  assert.equal(validateExternalEndpointUrl("https://localhost:8080/v1").valid, false);
  assert.equal(validateExternalEndpointUrl("https://127.0.0.1/v1").valid, false);
  assert.equal(validateExternalEndpointUrl("https://169.254.169.254/latest").valid, false);
  assert.equal(validateExternalEndpointUrl("https://10.0.0.5/v1").valid, false);
  assert.equal(validateExternalEndpointUrl("https://192.168.1.10/v1").valid, false);
  assert.equal(validateExternalEndpointUrl("https://user:pass@api.example.com/v1").valid, false);
  assert.equal(validateExternalEndpointUrl("https://api.openai.com/v1").valid, true);
});

test("attachment magic-byte validator enforces real signatures and blocks spoofed HTML", () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  assert.equal(validateAttachmentMagicBytes("photo.png", "image/png", pngBytes).valid, true);

  const fakePng = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  assert.equal(validateAttachmentMagicBytes("photo.png", "image/png", fakePng).valid, false);
  assert.equal(validateAttachmentMagicBytes("notes.txt", "text/plain", fakePng).valid, false);

  const validTxt = new TextEncoder().encode("Hello Adlix workspace");
  assert.equal(validateAttachmentMagicBytes("notes.txt", "text/plain", validTxt).valid, true);
});

test("branching resolver, memory extractor, and markdown export work deterministically", () => {
  const msgs: ChatMessage[] = [
    { id: "u1", conversationId: "c1", parentId: null, role: "user", content: "Hi", createdAt: "2026-01-01T00:00:01Z" },
    { id: "a1", conversationId: "c1", parentId: "u1", role: "assistant", content: "First", createdAt: "2026-01-01T00:00:02Z" },
    { id: "a2", conversationId: "c1", parentId: "u1", role: "assistant", content: "Second", createdAt: "2026-01-01T00:00:03Z", modelUsed: "openai/gpt-oss-20b" },
  ];

  const resolved = resolveActiveBranch(msgs, { u1: "a1" });
  assert.equal(resolved.path.length, 2);
  assert.equal(resolved.path[1].id, "a1");
  assert.equal(resolved.siblingsByMessageId["a1"].total, 2);

  const conv: Conversation = {
    id: "c1",
    title: "Test Chat",
    folderId: null,
    modelId: "auto",
    isPinned: false,
    isArchived: false,
    activeBranchByParent: {},
    messages: msgs,
    lastMessageAt: "2026-01-01T00:00:03Z",
    createdAt: "2026-01-01T00:00:01Z",
  };
  const md = formatConversationMarkdown(conv);
  assert.ok(md.includes("# Test Chat"));
  assert.ok(md.includes("Second"));

  assert.equal(
    extractExplicitMemoryCandidate("Remember that I prefer concise TypeScript code"),
    "I prefer concise TypeScript code"
  );
  assert.equal(
    extractExplicitMemoryCandidate("Remember my secret sk-123456"),
    null
  );

  const est = estimateInputTokens({
    requestId: "req-12345678",
    modelId: "auto",
    messages: [{ role: "user", content: "Hello world!" }],
    webSearch: false,
  });
  assert.ok(est >= 16);
});
