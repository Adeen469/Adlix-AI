import type { ChatMessage, Conversation, FolderProject, MemoryItem, UserPreferences } from "./types";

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
