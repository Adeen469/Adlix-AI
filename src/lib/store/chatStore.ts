import type { ChatMessage, Conversation, FolderProject, MemoryItem, UserPreferences } from "./types";
import type { UsageSummary } from "@/shared/contracts";

/**
 * Resolves the visible linear branch path for a tree of messages using `parentId`
 * and `activeBranchByParent` selections.
 */
export function resolveActiveBranch(
  messages: ChatMessage[],
  activeBranchByParent: Record<string, string>
): {
  path: ChatMessage[];
  siblingsByMessageId: Record<string, { index: number; total: number; siblingIds: string[] }>;
} {
  const childrenByParent = new Map<string, ChatMessage[]>();
  for (const m of messages) {
    const key = m.parentId ?? "__root__";
    const list = childrenByParent.get(key) ?? [];
    list.push(m);
    childrenByParent.set(key, list);
  }

  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  const path: ChatMessage[] = [];
  const siblingsByMessageId: Record<string, { index: number; total: number; siblingIds: string[] }> = {};
  const visited = new Set<string>();
  let parentKey = "__root__";

  while (true) {
    const candidates = childrenByParent.get(parentKey);
    if (!candidates || candidates.length === 0) break;

    const preferredId = activeBranchByParent[parentKey];
    let chosenIdx = candidates.findIndex((c) => c.id === preferredId);
    if (chosenIdx === -1) chosenIdx = candidates.length - 1;
    const chosen = candidates[chosenIdx];
    if (visited.has(chosen.id)) break; // guard against cycles
    visited.add(chosen.id);

    siblingsByMessageId[chosen.id] = {
      index: chosenIdx,
      total: candidates.length,
      siblingIds: candidates.map((c) => c.id),
    };

    path.push(chosen);
    parentKey = chosen.id;
  }

  return { path, siblingsByMessageId };
}

/**
 * Walks parentId pointers from `endMessageId` up to root to produce the exact
 * chronological message chain for regeneration or branched follow-ups.
 */
export function buildAncestorChain(
  messages: ChatMessage[],
  endMessageId: string | null
): ChatMessage[] {
  if (!endMessageId) return [];
  const byId = new Map<string, ChatMessage>();
  for (const m of messages) {
    byId.set(m.id, m);
  }
  const chain: ChatMessage[] = [];
  const visited = new Set<string>();
  let cursorId: string | null = endMessageId;
  while (cursorId) {
    if (visited.has(cursorId)) break;
    visited.add(cursorId);
    const msg = byId.get(cursorId);
    if (!msg) break;
    chain.push(msg);
    cursorId = msg.parentId;
  }
  chain.reverse();
  return chain;
}

export function deriveConversationTitle(firstPrompt: string): string {
  const cleaned = firstPrompt.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New chat";
  if (cleaned.length <= 44) return cleaned;
  return `${cleaned.slice(0, 44).trimEnd()}…`;
}

export function formatConversationMarkdown(conv: Conversation): string {
  const { path } = resolveActiveBranch(conv.messages, conv.activeBranchByParent);
  const lines: string[] = [
    `# ${conv.title}`,
    "",
    `_Exported from Adlix · ${new Date().toISOString()}_`,
    "",
    "---",
    "",
  ];

  for (const msg of path) {
    const heading = msg.role === "user" ? "## You" : `## Adlix${msg.modelUsed ? ` (${msg.modelUsed})` : ""}`;
    lines.push(heading, "", msg.content, "");
    if (msg.sources && msg.sources.length > 0) {
      lines.push("**Sources:**");
      msg.sources.forEach((s, idx) => {
        lines.push(`${idx + 1}. [${s.title}](${s.url})`);
      });
      lines.push("");
    }
  }

  return lines.join("\n");
}

export function extractExplicitMemoryCandidate(userPrompt: string): string | null {
  const trimmed = userPrompt.trim();
  const patterns = [
    /^(?:please\s+)?remember\s+that\s+(.+)$/i,
    /^(?:please\s+)?remember\s+my\s+(.+)$/i,
    /^from\s+now\s+on,?\s+(.+)$/i,
    /^always\s+(?:respond|reply|use|write)\s+(.+)$/i,
  ];
  for (const p of patterns) {
    const match = trimmed.match(p);
    if (match && match[1]) {
      const candidate = match[1].trim().slice(0, 240);
      // Never auto-store secrets/tokens/API keys as memory
      if (/(sk-|gsk_|AIza|Bearer\s|password|secret|otp)/i.test(candidate)) {
        return null;
      }
      return candidate;
    }
  }
  return null;
}

export interface ExportedAccountBundle {
  version: 1;
  exportedAt: string;
  preferences: UserPreferences;
  folders: FolderProject[];
  memories: MemoryItem[];
  conversations: Conversation[];
}

export function validateImportedBundle(raw: unknown): {
  valid: boolean;
  bundle?: ExportedAccountBundle;
  error?: string;
} {
  if (!raw || typeof raw !== "object") {
    return { valid: false, error: "Invalid JSON structure." };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1 || !Array.isArray(obj.conversations)) {
    return { valid: false, error: "Unsupported Adlix export format or version." };
  }
  if (obj.conversations.length > 500) {
    return { valid: false, error: "Import exceeds 500 conversation limit." };
  }
  return { valid: true, bundle: obj as unknown as ExportedAccountBundle };
}

function toSafeNonNegNumber(value: unknown, fallback: number): number {
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isFinite(num) ? Math.max(0, num) : fallback;
}

export function createDefaultGuestUsage(): UsageSummary {
  return {
    plan: "guest",
    quota: {
      limit: 5,
      used: 0,
      reserved: 0,
      remaining: 5,
      unit: "messages",
      windowEndsAt: new Date(Date.now() + 86_400_000).toISOString(),
    },
    search: {
      monthlyUsed: 0,
      monthlyCeiling: 800,
      remaining: 800,
    },
    accuracy: "server-enforced",
  };
}

export function normalizeUsageSummary(
  raw: unknown,
  fallbackPlan: "guest" | "free" = "guest"
): UsageSummary {
  if (!raw || typeof raw !== "object") {
    const base = createDefaultGuestUsage();
    if (fallbackPlan === "free") {
      return {
        ...base,
        plan: "free",
        quota: {
          ...base.quota,
          limit: 25000,
          remaining: 25000,
          unit: "tokens",
        },
      };
    }
    return base;
  }

  const obj = raw as Record<string, unknown>;
  const plan: "guest" | "free" =
    obj.plan === "free" ? "free" : obj.plan === "guest" ? "guest" : fallbackPlan;
  const rawQuota =
    obj.quota && typeof obj.quota === "object"
      ? (obj.quota as Record<string, unknown>)
      : {};
  const rawSearch =
    obj.search && typeof obj.search === "object"
      ? (obj.search as Record<string, unknown>)
      : {};

  const defaultLimit = plan === "guest" ? 5 : 25000;
  const limit = Math.max(1, toSafeNonNegNumber(rawQuota.limit, defaultLimit));
  const used = Math.min(limit, toSafeNonNegNumber(rawQuota.used, 0));
  const reserved = toSafeNonNegNumber(rawQuota.reserved, 0);
  const remaining = Math.min(
    limit,
    toSafeNonNegNumber(rawQuota.remaining, Math.max(0, limit - used - reserved))
  );
  const unit: "messages" | "tokens" =
    rawQuota.unit === "tokens"
      ? "tokens"
      : rawQuota.unit === "messages"
        ? "messages"
        : plan === "guest"
          ? "messages"
          : "tokens";

  const rawWindow =
    typeof rawQuota.windowEndsAt === "string" && !Number.isNaN(Date.parse(rawQuota.windowEndsAt))
      ? rawQuota.windowEndsAt
      : new Date(Date.now() + 86_400_000).toISOString();

  const monthlyCeiling = Math.max(1, toSafeNonNegNumber(rawSearch.monthlyCeiling, 800));
  const monthlyUsed = Math.min(monthlyCeiling, toSafeNonNegNumber(rawSearch.monthlyUsed, 0));
  const searchRemaining = Math.min(
    monthlyCeiling,
    toSafeNonNegNumber(rawSearch.remaining, Math.max(0, monthlyCeiling - monthlyUsed))
  );

  const accuracy: UsageSummary["accuracy"] =
    obj.accuracy === "provider-reported" ||
    obj.accuracy === "estimated" ||
    obj.accuracy === "server-enforced"
      ? obj.accuracy
      : "server-enforced";

  return {
    plan,
    quota: {
      limit,
      used,
      reserved,
      remaining,
      unit,
      windowEndsAt: rawWindow,
    },
    search: {
      monthlyUsed,
      monthlyCeiling,
      remaining: searchRemaining,
    },
    accuracy,
  };
}

export function formatQuotaDisplay(usage: {
  plan?: "guest" | "free";
  quota?: {
    limit?: number;
    used?: number;
    reserved?: number;
    remaining?: number;
    unit?: "messages" | "tokens";
  };
} | null | undefined) {
  const plan: "guest" | "free" = usage?.plan === "free" ? "free" : "guest";
  const defaultLimit = plan === "guest" ? 5 : 25000;
  const rawLimit = usage?.quota?.limit;
  const limit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? Math.max(1, rawLimit)
      : defaultLimit;

  const rawUsed = usage?.quota?.used;
  const safeRawUsed =
    typeof rawUsed === "number" && Number.isFinite(rawUsed) ? rawUsed : 0;
  const used = Math.min(limit, Math.max(0, safeRawUsed));

  const rawPercent = Number.isFinite(used / limit) ? Math.round((used / limit) * 100) : 0;
  const usedPercent = Math.max(0, Math.min(100, rawPercent));

  const rawRemaining = usage?.quota?.remaining;
  const remaining =
    typeof rawRemaining === "number" && Number.isFinite(rawRemaining)
      ? Math.max(0, rawRemaining)
      : Math.max(0, limit - used);

  const isLimitReached = used >= limit || remaining <= 0;

  const label =
    plan === "guest"
      ? isLimitReached
        ? "Guest limit reached"
        : "Guest allowance"
      : isLimitReached
        ? "Free 5h limit reached"
        : "Free 5h quota";

  const shortCounterText = `${used.toLocaleString()} / ${limit.toLocaleString()} used`;
  const unitLabel = usage?.quota?.unit === "tokens" ? "tokens" : "messages";

  return {
    used,
    limit,
    usedPercent,
    isLimitReached,
    label,
    shortCounterText,
    unitLabel,
  };
}

export function branchConversationAtMessage(
  conv: Conversation,
  upToMessageId: string,
  createId: () => string
): Conversation {
  const { path } = resolveActiveBranch(conv.messages, conv.activeBranchByParent);
  const cutoffIdx = path.findIndex((m) => m.id === upToMessageId);
  const slice = cutoffIdx >= 0 ? path.slice(0, cutoffIdx + 1) : path;
  const newConvId = createId();
  const now = new Date().toISOString();

  let prevId: string | null = null;
  const clonedMessages: ChatMessage[] = slice.map((m) => {
    const nextId = createId();
    const cloned: ChatMessage = {
      ...m,
      id: nextId,
      conversationId: newConvId,
      parentId: prevId,
    };
    prevId = nextId;
    return cloned;
  });

  return {
    ...conv,
    id: newConvId,
    title: `${conv.title} (Branch)`.slice(0, 80),
    isPinned: false,
    isArchived: false,
    shareId: undefined,
    shareToken: undefined,
    activeBranchByParent: {},
    messages: clonedMessages,
    lastMessageAt: now,
    createdAt: now,
  };
}

export function duplicateConversation(
  conv: Conversation,
  createId: () => string
): Conversation {
  const newConvId = createId();
  const now = new Date().toISOString();
  const idMap = new Map<string, string>();
  for (const m of conv.messages) {
    idMap.set(m.id, createId());
  }

  const clonedMessages: ChatMessage[] = conv.messages.map((m) => ({
    ...m,
    id: idMap.get(m.id)!,
    conversationId: newConvId,
    parentId: m.parentId ? idMap.get(m.parentId) ?? null : null,
  }));

  const clonedBranches: Record<string, string> = {};
  for (const [k, v] of Object.entries(conv.activeBranchByParent)) {
    const mappedKey = k === "__root__" ? "__root__" : idMap.get(k);
    const mappedVal = idMap.get(v);
    if (mappedKey && mappedVal) {
      clonedBranches[mappedKey] = mappedVal;
    }
  }

  return {
    ...conv,
    id: newConvId,
    title: `${conv.title} (Copy)`.slice(0, 80),
    isPinned: false,
    isArchived: false,
    shareId: undefined,
    shareToken: undefined,
    activeBranchByParent: clonedBranches,
    messages: clonedMessages,
    lastMessageAt: now,
    createdAt: now,
  };
}

export const SIDEBAR_WIDTH_BOUNDS = {
  min: 220,
  default: 260,
  max: 360,
} as const;

export const CANVAS_WIDTH_BOUNDS = {
  min: 320,
  default: 460,
  max: 780,
} as const;

export function clampSidebarWidth(
  proposedWidth: number,
  viewportWidth: number,
  canvasReservedWidth = 0
): number {
  const minChatWidth = 320;
  const availableMax = Math.max(
    SIDEBAR_WIDTH_BOUNDS.min,
    viewportWidth - canvasReservedWidth - minChatWidth
  );
  const upper = Math.min(SIDEBAR_WIDTH_BOUNDS.max, availableMax);
  return Math.round(Math.max(SIDEBAR_WIDTH_BOUNDS.min, Math.min(upper, proposedWidth)));
}

export function clampCanvasWidth(
  proposedWidth: number,
  viewportWidth: number,
  sidebarReservedWidth = 0
): number {
  const minChatWidth = 560;
  const availableMax = Math.max(
    CANVAS_WIDTH_BOUNDS.min,
    viewportWidth - sidebarReservedWidth - minChatWidth
  );
  const upper = Math.min(CANVAS_WIDTH_BOUNDS.max, availableMax);
  return Math.round(Math.max(CANVAS_WIDTH_BOUNDS.min, Math.min(upper, proposedWidth)));
}

export type SidebarHistoryViewState = "list" | "skeleton" | "empty";

export function computeSidebarHistoryViewState(params: {
  hydrated: boolean;
  hasInitialLoadFinished: boolean;
  isCloudSyncing: boolean;
  totalCount: number;
  visibleCount: number;
}): SidebarHistoryViewState {
  if (params.visibleCount > 0) return "list";
  if (!params.hydrated) return "skeleton";
  if (!params.hasInitialLoadFinished) return "skeleton";
  if (params.isCloudSyncing && params.totalCount === 0) return "skeleton";
  return "empty";
}

export interface PendingConversationOps {
  upserted: Map<string, Conversation>;
  renamedTitles: Map<string, string>;
  deletedIds: Set<string>;
}

export function createPendingConversationOps(): PendingConversationOps {
  return {
    upserted: new Map(),
    renamedTitles: new Map(),
    deletedIds: new Set(),
  };
}

export function reconcileCloudConversations(
  cloudConversations: Conversation[],
  pending: PendingConversationOps
): Conversation[] {
  const resultMap = new Map<string, Conversation>();
  for (const conv of cloudConversations) {
    if (pending.deletedIds.has(conv.id)) continue;
    const renamed = pending.renamedTitles.get(conv.id);
    resultMap.set(conv.id, renamed !== undefined ? { ...conv, title: renamed } : conv);
  }
  for (const [id, localConv] of pending.upserted.entries()) {
    if (pending.deletedIds.has(id)) continue;
    const renamed = pending.renamedTitles.get(id);
    const existing = resultMap.get(id);
    if (!existing) {
      resultMap.set(id, renamed !== undefined ? { ...localConv, title: renamed } : localConv);
    } else if (localConv.lastMessageAt >= existing.lastMessageAt) {
      resultMap.set(id, {
        ...localConv,
        title: renamed !== undefined ? renamed : localConv.title,
      });
    }
  }
  return Array.from(resultMap.values()).sort((a, b) =>
    b.lastMessageAt.localeCompare(a.lastMessageAt)
  );
}

export function areConversationsEqual(a: Conversation[], b: Conversation[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ca = a[i];
    const cb = b[i];
    if (
      ca.id !== cb.id ||
      ca.title !== cb.title ||
      ca.folderId !== cb.folderId ||
      ca.isPinned !== cb.isPinned ||
      ca.isArchived !== cb.isArchived ||
      ca.lastMessageAt !== cb.lastMessageAt ||
      ca.messages.length !== cb.messages.length ||
      (ca.canvas?.updatedAt ?? null) !== (cb.canvas?.updatedAt ?? null)
    ) {
      return false;
    }
    const lastA = ca.messages[ca.messages.length - 1];
    const lastB = cb.messages[cb.messages.length - 1];
    if (lastA?.id !== lastB?.id || lastA?.content !== lastB?.content) {
      return false;
    }
  }
  return true;
}

