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
  areConversationsEqual,
  branchConversationAtMessage,
  buildAncestorChain,
  CANVAS_WIDTH_BOUNDS,
  clampCanvasWidth,
  clampSidebarWidth,
  computeSidebarHistoryViewState,
  createDefaultGuestUsage,
  createPendingConversationOps,
  duplicateConversation,
  extractExplicitMemoryCandidate,
  formatConversationMarkdown,
  formatQuotaDisplay,
  normalizeUsageSummary,
  reconcileCloudConversations,
  resolveActiveBranch,
  SIDEBAR_WIDTH_BOUNDS,
} from "../../src/lib/store/chatStore";
import { getDateBucket } from "../../src/lib/utils";
import {
  deriveProfileFromUser,
  formatAuthErrorMessage,
  isUuid,
  mergeCloudAndGuestWorkspace,
  sanitizeAvatarUrl,
  sortMessagesParentFirst,
  validateAuthEmail,
} from "../../src/lib/supabase/sync";
import type { ChatMessage, Conversation, FolderProject } from "../../src/lib/store/types";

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

test("formatQuotaDisplay formats used/total counts, progressive fill percentage, and limit-reached labels", () => {
  const guestStart = formatQuotaDisplay({
    plan: "guest",
    quota: { limit: 5, used: 0, reserved: 0, remaining: 5, unit: "messages" },
  });
  assert.equal(guestStart.shortCounterText, "0 / 5 used");
  assert.equal(guestStart.usedPercent, 0);
  assert.equal(guestStart.isLimitReached, false);
  assert.equal(guestStart.label, "Guest allowance");

  const guestOne = formatQuotaDisplay({
    plan: "guest",
    quota: { limit: 5, used: 1, reserved: 0, remaining: 4, unit: "messages" },
  });
  assert.equal(guestOne.shortCounterText, "1 / 5 used");
  assert.equal(guestOne.usedPercent, 20);
  assert.equal(guestOne.isLimitReached, false);

  const guestFull = formatQuotaDisplay({
    plan: "guest",
    quota: { limit: 5, used: 5, reserved: 0, remaining: 0, unit: "messages" },
  });
  assert.equal(guestFull.shortCounterText, "5 / 5 used");
  assert.equal(guestFull.usedPercent, 100);
  assert.equal(guestFull.isLimitReached, true);
  assert.equal(guestFull.label, "Guest limit reached");

  const freePartial = formatQuotaDisplay({
    plan: "free",
    quota: { limit: 25000, used: 5000, reserved: 0, remaining: 20000, unit: "tokens" },
  });
  assert.equal(freePartial.shortCounterText, "5,000 / 25,000 used");
  assert.equal(freePartial.usedPercent, 20);
  assert.equal(freePartial.isLimitReached, false);
  assert.equal(freePartial.label, "Free 5h quota");

  const freeFull = formatQuotaDisplay({
    plan: "free",
    quota: { limit: 25000, used: 25000, reserved: 0, remaining: 0, unit: "tokens" },
  });
  assert.equal(freeFull.shortCounterText, "25,000 / 25,000 used");
  assert.equal(freeFull.usedPercent, 100);
  assert.equal(freeFull.isLimitReached, true);
  assert.equal(freeFull.label, "Free 5h limit reached");
});

test("branchConversationAtMessage and duplicateConversation preserve chain cleanly with new IDs", () => {
  const conv: Conversation = {
    id: "orig-conv",
    title: "Architecture Chat",
    folderId: null,
    modelId: "auto",
    isPinned: true,
    isArchived: false,
    activeBranchByParent: {},
    messages: [
      { id: "m1", conversationId: "orig-conv", parentId: null, role: "user", content: "Q1", createdAt: "2026-01-01T00:00:01Z" },
      { id: "m2", conversationId: "orig-conv", parentId: "m1", role: "assistant", content: "A1", createdAt: "2026-01-01T00:00:02Z" },
      { id: "m3", conversationId: "orig-conv", parentId: "m2", role: "user", content: "Q2", createdAt: "2026-01-01T00:00:03Z" },
    ],
    lastMessageAt: "2026-01-01T00:00:03Z",
    createdAt: "2026-01-01T00:00:01Z",
  };

  let seq = 0;
  const branched = branchConversationAtMessage(conv, "m2", () => `id-${++seq}`);
  assert.equal(branched.title, "Architecture Chat (Branch)");
  assert.equal(branched.isPinned, false);
  assert.equal(branched.messages.length, 2);
  assert.equal(branched.messages[0].parentId, null);
  assert.equal(branched.messages[1].parentId, branched.messages[0].id);

  const dup = duplicateConversation(conv, () => `id-${++seq}`);
  assert.equal(dup.title, "Architecture Chat (Copy)");
  assert.equal(dup.messages.length, 3);
  assert.notEqual(dup.id, conv.id);
  assert.equal(dup.messages[2].parentId, dup.messages[1].id);
});

test("clampSidebarWidth and clampCanvasWidth enforce limited drag bounds and 320px minimum chat space", () => {
  assert.equal(clampSidebarWidth(100, 1440, 0), SIDEBAR_WIDTH_BOUNDS.min);
  assert.equal(clampSidebarWidth(500, 1440, 0), SIDEBAR_WIDTH_BOUNDS.max);
  assert.equal(clampSidebarWidth(295.4, 1440, 0), 295);
  // Viewport 1024 with Canvas 450px reserves 320px chat -> max sidebar 254px
  assert.equal(clampSidebarWidth(340, 1024, 450), 254);

  assert.equal(clampCanvasWidth(200, 1440, 260), CANVAS_WIDTH_BOUNDS.min);
  assert.equal(clampCanvasWidth(950, 1440, 260), CANVAS_WIDTH_BOUNDS.max);
  assert.equal(clampCanvasWidth(610, 1440, 260), 610);
  // Viewport 1024 with Sidebar 260px reserves 320px chat -> max canvas 444px
  assert.equal(clampCanvasWidth(700, 1024, 260), 444);
});

test("getDateBucket groups chats into ChatGPT date sections including Previous 30 Days", () => {
  const now = new Date(2026, 11, 31, 15, 0, 0);
  const daysAgo = (days: number) =>
    new Date(2026, 11, 31 - days, 12, 0, 0).toISOString();

  assert.equal(getDateBucket(daysAgo(0), now), "Today");
  assert.equal(getDateBucket(daysAgo(1), now), "Yesterday");
  assert.equal(getDateBucket(daysAgo(5), now), "Previous 7 Days");
  assert.equal(getDateBucket(daysAgo(14), now), "Previous 30 Days");
  assert.equal(getDateBucket(daysAgo(45), now), "Older");
});

test("buildAncestorChain resolves multi-level branch histories and guards against cycles", () => {
  const tree: ChatMessage[] = [
    { id: "u1", conversationId: "c1", parentId: null, role: "user", content: "Root prompt", createdAt: "2026-01-01T00:00:01Z" },
    { id: "a1", conversationId: "c1", parentId: "u1", role: "assistant", content: "Reply 1", createdAt: "2026-01-01T00:00:02Z" },
    { id: "a1_alt", conversationId: "c1", parentId: "u1", role: "assistant", content: "Reply 2", createdAt: "2026-01-01T00:00:03Z" },
    { id: "u2", conversationId: "c1", parentId: "a1", role: "user", content: "Follow-up on A1", createdAt: "2026-01-01T00:00:04Z" },
    { id: "u2_alt", conversationId: "c1", parentId: "a1_alt", role: "user", content: "Follow-up on A1_alt", createdAt: "2026-01-01T00:00:05Z" },
    { id: "a2_alt", conversationId: "c1", parentId: "u2_alt", role: "assistant", content: "Deep branch reply", createdAt: "2026-01-01T00:00:06Z" },
  ];

  const mainChain = buildAncestorChain(tree, "u2");
  assert.deepEqual(
    mainChain.map((m) => m.id),
    ["u1", "a1", "u2"]
  );

  const altChain = buildAncestorChain(tree, "a2_alt");
  assert.deepEqual(
    altChain.map((m) => m.id),
    ["u1", "a1_alt", "u2_alt", "a2_alt"]
  );

  assert.deepEqual(buildAncestorChain(tree, null), []);
  assert.deepEqual(buildAncestorChain(tree, "missing-id"), []);

  // Cycle guard
  const cyclic: ChatMessage[] = [
    { id: "x1", conversationId: "c2", parentId: "x2", role: "user", content: "A", createdAt: "2026-01-01T00:00:01Z" },
    { id: "x2", conversationId: "c2", parentId: "x1", role: "assistant", content: "B", createdAt: "2026-01-01T00:00:02Z" },
  ];
  const cycleSafe = buildAncestorChain(cyclic, "x2");
  assert.equal(cycleSafe.length, 2);

  // Assistant-level regeneration creates sibling under user message while user keeps 1/1
  const regenResolved = resolveActiveBranch(tree, { u1: "a1" });
  assert.deepEqual(
    regenResolved.path.map((m) => m.id),
    ["u1", "a1", "u2"]
  );
  assert.equal(regenResolved.siblingsByMessageId["u1"].total, 1);
  assert.equal(regenResolved.siblingsByMessageId["a1"].index, 0);
  assert.equal(regenResolved.siblingsByMessageId["a1"].total, 2);

  const switchedRegen = resolveActiveBranch(tree, { u1: "a1_alt" });
  assert.deepEqual(
    switchedRegen.path.map((m) => m.id),
    ["u1", "a1_alt", "u2_alt", "a2_alt"]
  );
  assert.equal(switchedRegen.siblingsByMessageId["a1_alt"].index, 1);
  assert.equal(switchedRegen.siblingsByMessageId["a1_alt"].total, 2);
});

test("validateAuthEmail, formatAuthErrorMessage, and deriveProfileFromUser handle edge cases cleanly", () => {
  assert.equal(validateAuthEmail("").valid, false);
  assert.equal(validateAuthEmail("not-an-email").valid, false);
  assert.equal(validateAuthEmail("user@domain").valid, false);

  const ok = validateAuthEmail("  User.Name+adlix@Example.COM ");
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, "user.name+adlix@example.com");

  assert.match(
    formatAuthErrorMessage(new Error("Token has expired or is invalid"), "verify_otp"),
    /expired/i
  );
  assert.match(
    formatAuthErrorMessage(new Error("Invalid otp token"), "verify_otp"),
    /Incorrect 6-digit code/i
  );
  assert.match(
    formatAuthErrorMessage(new Error("over_email_send_rate_limit"), "send_otp"),
    /Too many attempts/i
  );

  assert.equal(sanitizeAvatarUrl("javascript:alert(1)"), null);
  assert.equal(
    sanitizeAvatarUrl("https://lh3.googleusercontent.com/a/avatar.png"),
    "https://lh3.googleusercontent.com/a/avatar.png"
  );

  const profile = deriveProfileFromUser({
    id: "11111111-1111-4111-8111-111111111111",
    email: "adeen@example.com",
    user_metadata: {
      full_name: "Adeen Khan",
      picture: "https://lh3.googleusercontent.com/a/photo",
    },
  });
  assert.equal(profile.displayName, "Adeen Khan");
  assert.equal(profile.avatarUrl, "https://lh3.googleusercontent.com/a/photo");

  const emailOnly = deriveProfileFromUser({
    id: "22222222-2222-4222-8222-222222222222",
    email: "builder@adlix.ai",
    user_metadata: {},
  });
  assert.equal(emailOnly.displayName, "builder");
  assert.equal(emailOnly.avatarUrl, null);
});

test("mergeCloudAndGuestWorkspace migrates guest chats with valid UUIDs and parent-first message order", () => {
  let counter = 0;
  const fakeUuid = () => {
    counter += 1;
    const suffix = String(counter).padStart(12, "0");
    return `00000000-0000-4000-8000-${suffix}`;
  };

  const guestFolder: FolderProject = {
    id: "legacy-folder",
    name: "Guest Work",
    color: "#10a37f",
    systemPrompt: "",
    createdAt: "2026-12-31T00:00:00Z",
  };

  const guestConv: Conversation = {
    id: "legacy-conv",
    title: "Guest Prompt",
    folderId: "legacy-folder",
    modelId: "auto",
    isPinned: false,
    isArchived: false,
    activeBranchByParent: { __root__: "m-user", "m-user": "m-assistant" },
    messages: [
      {
        id: "m-assistant",
        conversationId: "legacy-conv",
        parentId: "m-user",
        role: "assistant",
        content: "Guest reply",
        createdAt: "2026-12-31T00:00:02Z",
      },
      {
        id: "m-user",
        conversationId: "legacy-conv",
        parentId: null,
        role: "user",
        content: "Hello guest",
        createdAt: "2026-12-31T00:00:01Z",
      },
    ],
    lastMessageAt: "2026-12-31T00:00:02Z",
    createdAt: "2026-12-31T00:00:01Z",
  };

  const cloudConv: Conversation = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    title: "Existing Cloud Chat",
    folderId: null,
    modelId: "auto",
    isPinned: false,
    isArchived: false,
    activeBranchByParent: {},
    messages: [],
    lastMessageAt: "2026-12-30T00:00:00Z",
    createdAt: "2026-12-30T00:00:00Z",
  };

  const migrated = mergeCloudAndGuestWorkspace({
    cloudFolders: [],
    cloudConversations: [cloudConv],
    cloudMemories: [],
    guestFolders: [guestFolder],
    guestConversations: [guestConv],
    guestMemories: [],
    isGuestMigration: true,
    generateUuid: fakeUuid,
  });

  assert.equal(migrated.foldersToUpload.length, 1);
  assert.equal(isUuid(migrated.foldersToUpload[0].id), true);
  assert.equal(migrated.conversationsToUpload.length, 1);

  const uploadedConv = migrated.conversationsToUpload[0];
  assert.equal(isUuid(uploadedConv.id), true);
  assert.equal(uploadedConv.folderId, migrated.foldersToUpload[0].id);
  // Parent user message must come before child assistant message
  assert.equal(uploadedConv.messages[0].role, "user");
  assert.equal(uploadedConv.messages[1].role, "assistant");
  assert.equal(uploadedConv.messages[1].parentId, uploadedConv.messages[0].id);
  assert.equal(migrated.mergedConversations.length, 2);

  // When isGuestMigration is false (page reload while logged in), cloud wins
  const onReload = mergeCloudAndGuestWorkspace({
    cloudFolders: [],
    cloudConversations: [cloudConv],
    cloudMemories: [],
    guestFolders: [guestFolder],
    guestConversations: [guestConv],
    guestMemories: [],
    isGuestMigration: false,
    generateUuid: fakeUuid,
  });
  assert.equal(onReload.conversationsToUpload.length, 0);
  assert.deepEqual(
    onReload.mergedConversations.map((c) => c.id),
    [cloudConv.id]
  );

  // Verify cycle-safe sorting
  const sorted = sortMessagesParentFirst(guestConv.messages);
  assert.equal(sorted[0].id, "m-user");
  assert.equal(sorted[1].id, "m-assistant");
});

test("computeSidebarHistoryViewState shows cached list immediately, skeletons only on initial empty load, and empty state after load finishes", () => {
  // Cached chats present -> always list even while cloud sync is running
  assert.equal(
    computeSidebarHistoryViewState({
      hydrated: true,
      hasInitialLoadFinished: false,
      isCloudSyncing: true,
      totalCount: 3,
      visibleCount: 3,
    }),
    "list"
  );

  // Pre-hydration or first load with 0 cached chats -> skeleton (never flashes empty state)
  assert.equal(
    computeSidebarHistoryViewState({
      hydrated: false,
      hasInitialLoadFinished: false,
      isCloudSyncing: false,
      totalCount: 0,
      visibleCount: 0,
    }),
    "skeleton"
  );
  assert.equal(
    computeSidebarHistoryViewState({
      hydrated: true,
      hasInitialLoadFinished: false,
      isCloudSyncing: true,
      totalCount: 0,
      visibleCount: 0,
    }),
    "skeleton"
  );

  // Guest (zero network wait -> hasInitialLoadFinished=true immediately) with no chats -> empty state
  assert.equal(
    computeSidebarHistoryViewState({
      hydrated: true,
      hasInitialLoadFinished: true,
      isCloudSyncing: false,
      totalCount: 0,
      visibleCount: 0,
    }),
    "empty"
  );
});

test("reconcileCloudConversations and areConversationsEqual preserve in-flight create/rename/delete during background sync", () => {
  const convA: Conversation = {
    id: "a",
    title: "Original A",
    folderId: null,
    modelId: "auto",
    isPinned: false,
    isArchived: false,
    activeBranchByParent: {},
    messages: [],
    lastMessageAt: "2026-12-31T08:00:00Z",
    createdAt: "2026-12-31T08:00:00Z",
  };
  const convB: Conversation = {
    ...convA,
    id: "b",
    title: "Chat B",
    lastMessageAt: "2026-12-31T09:00:00Z",
  };
  const convNewLocal: Conversation = {
    ...convA,
    id: "c-local",
    title: "Created While Syncing",
    lastMessageAt: "2026-12-31T10:00:00Z",
  };

  assert.equal(areConversationsEqual([convA, convB], [{ ...convA }, { ...convB }]), true);
  assert.equal(
    areConversationsEqual([convA, convB], [{ ...convA, title: "Renamed A" }, convB]),
    false
  );

  const pending = createPendingConversationOps();
  pending.renamedTitles.set("a", "Renamed A");
  pending.deletedIds.add("b");
  pending.upserted.set("c-local", convNewLocal);

  const reconciled = reconcileCloudConversations([convB, convA], pending);
  assert.deepEqual(
    reconciled.map((c) => ({ id: c.id, title: c.title })),
    [
      { id: "c-local", title: "Created While Syncing" },
      { id: "a", title: "Renamed A" },
    ]
  );
});

test("formatQuotaDisplay and normalizeUsageSummary never emit NaN and clamp progress between 0 and 100%", () => {
  // Missing / undefined / NaN values treat used as 0 -> "0 / 5 used" with empty bar
  const fromUndefined = formatQuotaDisplay({
    plan: "guest",
    quota: {
      limit: 5,
      used: undefined,
      reserved: undefined,
      remaining: undefined,
      unit: "messages",
    },
  });
  assert.equal(fromUndefined.used, 0);
  assert.equal(fromUndefined.usedPercent, 0);
  assert.equal(fromUndefined.shortCounterText, "0 / 5 used");
  assert.equal(fromUndefined.isLimitReached, false);

  const fromNaN = formatQuotaDisplay({
    plan: "guest",
    quota: {
      limit: Number.NaN,
      used: Number.NaN,
      remaining: Number.NaN,
    },
  });
  assert.equal(fromNaN.used, 0);
  assert.equal(fromNaN.limit, 5);
  assert.equal(fromNaN.usedPercent, 0);
  assert.equal(fromNaN.shortCounterText, "0 / 5 used");

  // Out-of-range values clamp strictly within [0, 100]
  const clampedHigh = formatQuotaDisplay({
    plan: "guest",
    quota: { limit: 5, used: 12, remaining: -3 },
  });
  assert.equal(clampedHigh.used, 5);
  assert.equal(clampedHigh.usedPercent, 100);

  const clampedNegative = formatQuotaDisplay({
    plan: "guest",
    quota: { limit: 5, used: -4, remaining: 9 },
  });
  assert.equal(clampedNegative.used, 0);
  assert.equal(clampedNegative.usedPercent, 0);

  // Worker partial payload without used/remaining/search normalizes cleanly
  const normalizedPartial = normalizeUsageSummary({
    plan: "guest",
    quota: { limit: 5, unit: "messages" },
  });
  assert.equal(normalizedPartial.quota.used, 0);
  assert.equal(normalizedPartial.quota.remaining, 5);
  assert.equal(normalizedPartial.search.monthlyUsed, 0);
  assert.equal(normalizedPartial.search.monthlyCeiling, 800);

  const def = createDefaultGuestUsage();
  assert.equal(def.quota.used, 0);
  assert.equal(def.quota.limit, 5);
  assert.equal(def.quota.remaining, 5);
});




