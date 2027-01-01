import type { SupabaseClient, User } from "@supabase/supabase-js";
import type {
  CanvasDoc,
  ChatMessage,
  Conversation,
  FolderProject,
  MemoryItem,
  ThemePreference,
  UserPreferences,
} from "../store/types";

export interface UserProfile {
  id: string;
  email: string | null;
  displayName: string;
  avatarUrl: string | null;
  preferences?: Partial<UserPreferences>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): boolean {
  return Boolean(value && UUID_RE.test(value));
}

export function sanitizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // Reject invalid URLs
  }
  return null;
}

export function validateAuthEmail(rawEmail: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized: "", error: "Please enter your email address." };
  }
  if (normalized.length > 254 || !EMAIL_RE.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Please enter a valid email address (for example, name@domain.com).",
    };
  }
  return { valid: true, normalized };
}

export function formatAuthErrorMessage(
  err: unknown,
  context: "send_otp" | "verify_otp" | "google"
): string {
  const rawMessage =
    err && typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string"
      ? (err as { message: string }).message
      : "";
  const lower = rawMessage.toLowerCase();

  if (lower.includes("rate limit") || lower.includes("too many requests") || lower.includes("429") || lower.includes("over_email_send_rate_limit")) {
    return "Too many attempts. Please wait a few seconds before trying again.";
  }
  if (lower.includes("invalid email") || lower.includes("unable to validate email")) {
    return "Please enter a valid email address.";
  }
  if (context === "verify_otp") {
    if (lower.includes("expired") || lower.includes("otp_expired")) {
      return "This 6-digit code has expired. Please request a new code.";
    }
    if (
      lower.includes("invalid") ||
      lower.includes("token") ||
      lower.includes("otp") ||
      lower.includes("403") ||
      lower.includes("400")
    ) {
      return "Incorrect 6-digit code. Check the code in your email and try again.";
    }
    return rawMessage || "Could not verify your 6-digit code. Please try again.";
  }
  if (context === "google") {
    if (lower.includes("provider is not enabled")) {
      return "Google sign-in is not enabled in Supabase Auth yet.";
    }
    return rawMessage || "Could not start Google sign-in. Please try again.";
  }
  return rawMessage || "Could not send verification code. Please try again.";
}

export function deriveProfileFromUser(
  user: Pick<User, "id" | "email" | "user_metadata">,
  existing?: { displayName?: string | null; avatarUrl?: string | null }
): { displayName: string; avatarUrl: string | null; email: string | null } {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const email = user.email ?? null;
  const metaName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    (typeof meta.preferred_username === "string" && meta.preferred_username.trim()) ||
    "";
  const emailFallback = email ? email.split("@")[0] : "User";
  const displayName = metaName || existing?.displayName?.trim() || emailFallback;
  const avatarUrl =
    sanitizeAvatarUrl(meta.avatar_url) ||
    sanitizeAvatarUrl(meta.picture) ||
    sanitizeAvatarUrl(existing?.avatarUrl) ||
    null;
  return { displayName, avatarUrl, email };
}

export function sortMessagesParentFirst(messages: ChatMessage[]): ChatMessage[] {
  const sorted = [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const byId = new Set(sorted.map((m) => m.id));
  const placed = new Set<string>();
  const result: ChatMessage[] = [];
  let remaining = sorted;

  // Iteratively emit messages whose parent is null, outside the set, or already placed
  while (remaining.length > 0) {
    const nextRemaining: ChatMessage[] = [];
    let progressed = false;
    for (const msg of remaining) {
      if (!msg.parentId || !byId.has(msg.parentId) || placed.has(msg.parentId)) {
        result.push(msg);
        placed.add(msg.id);
        progressed = true;
      } else {
        nextRemaining.push(msg);
      }
    }
    if (!progressed) {
      // Break cycles gracefully
      result.push(...nextRemaining);
      break;
    }
    remaining = nextRemaining;
  }

  return result;
}

export function normalizeWorkspaceForSync(
  input: {
    folders: FolderProject[];
    conversations: Conversation[];
    memories: MemoryItem[];
  },
  generateUuid: () => string
): {
  folders: FolderProject[];
  conversations: Conversation[];
  memories: MemoryItem[];
} {
  const folderIdMap = new Map<string, string>();
  const mapFolderId = (id: string) => {
    if (isUuid(id)) return id;
    const existing = folderIdMap.get(id);
    if (existing) return existing;
    const next = generateUuid();
    folderIdMap.set(id, next);
    return next;
  };

  const folders: FolderProject[] = input.folders.map((f) => ({
    ...f,
    id: mapFolderId(f.id),
  }));

  const convIdMap = new Map<string, string>();
  const mapConvId = (id: string) => {
    if (isUuid(id)) return id;
    const existing = convIdMap.get(id);
    if (existing) return existing;
    const next = generateUuid();
    convIdMap.set(id, next);
    return next;
  };

  const conversations: Conversation[] = input.conversations.map((conv) => {
    const nextConvId = mapConvId(conv.id);
    const msgIdMap = new Map<string, string>();
    const mapMsgId = (id: string) => {
      if (isUuid(id)) return id;
      const existing = msgIdMap.get(id);
      if (existing) return existing;
      const next = generateUuid();
      msgIdMap.set(id, next);
      return next;
    };

    const normalizedMessages: ChatMessage[] = sortMessagesParentFirst(
      conv.messages.map((m) => ({
        ...m,
        id: mapMsgId(m.id),
        conversationId: nextConvId,
        parentId: m.parentId ? mapMsgId(m.parentId) : null,
      }))
    );

    const normalizedBranches: Record<string, string> = {};
    for (const [k, v] of Object.entries(conv.activeBranchByParent ?? {})) {
      const mappedKey = k === "__root__" ? "__root__" : mapMsgId(k);
      const mappedVal = mapMsgId(v);
      normalizedBranches[mappedKey] = mappedVal;
    }

    const normalizedCanvas: CanvasDoc | null | undefined = conv.canvas
      ? {
          ...conv.canvas,
          id: isUuid(conv.canvas.id) ? conv.canvas.id : generateUuid(),
          conversationId: nextConvId,
        }
      : conv.canvas;

    return {
      ...conv,
      id: nextConvId,
      folderId: conv.folderId ? mapFolderId(conv.folderId) : null,
      messages: normalizedMessages,
      activeBranchByParent: normalizedBranches,
      canvas: normalizedCanvas,
    };
  });

  const memories: MemoryItem[] = input.memories.map((mem) => ({
    ...mem,
    id: isUuid(mem.id) ? mem.id : generateUuid(),
    sourceConversationId: mem.sourceConversationId
      ? mapConvId(mem.sourceConversationId)
      : undefined,
  }));

  return { folders, conversations, memories };
}

export function mergeCloudAndGuestWorkspace(params: {
  cloudFolders: FolderProject[];
  cloudConversations: Conversation[];
  cloudMemories: MemoryItem[];
  guestFolders: FolderProject[];
  guestConversations: Conversation[];
  guestMemories: MemoryItem[];
  isGuestMigration: boolean;
  generateUuid: () => string;
}): {
  mergedFolders: FolderProject[];
  mergedConversations: Conversation[];
  mergedMemories: MemoryItem[];
  foldersToUpload: FolderProject[];
  conversationsToUpload: Conversation[];
  memoriesToUpload: MemoryItem[];
} {
  const normalizedGuest = normalizeWorkspaceForSync(
    {
      folders: params.guestFolders,
      conversations: params.guestConversations,
      memories: params.guestMemories,
    },
    params.generateUuid
  );

  const cloudFolderIds = new Set(params.cloudFolders.map((f) => f.id));
  const foldersToUpload = normalizedGuest.folders.filter((f) => !cloudFolderIds.has(f.id));
  const mergedFolders = [...params.cloudFolders, ...foldersToUpload];

  const cloudById = new Map(params.cloudConversations.map((c) => [c.id, c]));
  const conversationsToUpload = normalizedGuest.conversations.filter((c) => {
    if (c.messages.length === 0) return false;
    const cloud = cloudById.get(c.id);
    return !cloud || c.messages.length > cloud.messages.length;
  });
  const uploadIds = new Set(conversationsToUpload.map((c) => c.id));
  const mergedConversations = [
    ...conversationsToUpload,
    ...params.cloudConversations.filter((c) => !uploadIds.has(c.id)),
  ].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));

  const cloudMemContents = new Set(params.cloudMemories.map((m) => m.content.trim().toLowerCase()));
  const cloudMemIds = new Set(params.cloudMemories.map((m) => m.id));
  const memoriesToUpload = normalizedGuest.memories.filter(
    (m) => !cloudMemIds.has(m.id) && !cloudMemContents.has(m.content.trim().toLowerCase())
  );
  const mergedMemories = [...memoriesToUpload, ...params.cloudMemories];

  return {
    mergedFolders,
    mergedConversations,
    mergedMemories,
    foldersToUpload,
    conversationsToUpload,
    memoriesToUpload,
  };
}

export async function upsertAndLoadUserProfile(
  supabase: SupabaseClient,
  user: User
): Promise<UserProfile> {
  const { data: existing } = await supabase
    .from("profiles")
    .select("id, email, display_name, avatar_url, theme, default_model, custom_instructions, memory_enabled")
    .eq("id", user.id)
    .maybeSingle();

  const derived = deriveProfileFromUser(user, {
    displayName: existing?.display_name,
    avatarUrl: existing?.avatar_url,
  });

  if (existing) {
    await supabase
      .from("profiles")
      .update({
        email: derived.email,
        display_name: derived.displayName,
        avatar_url: derived.avatarUrl,
      })
      .eq("id", user.id);
  } else {
    await supabase.from("profiles").upsert(
      {
        id: user.id,
        email: derived.email,
        display_name: derived.displayName,
        avatar_url: derived.avatarUrl,
      },
      { onConflict: "id" }
    );
  }

  return {
    id: user.id,
    email: derived.email,
    displayName: derived.displayName,
    avatarUrl: derived.avatarUrl,
    preferences: existing
      ? {
          theme: (existing.theme as ThemePreference) || "dark",
          defaultModel: existing.default_model || "auto",
          customInstructions: existing.custom_instructions ?? "",
          memoryEnabled: existing.memory_enabled ?? true,
        }
      : undefined,
  };
}

export async function uploadWorkspaceItemsToSupabase(
  supabase: SupabaseClient,
  userId: string,
  items: {
    folders?: FolderProject[];
    conversations?: Conversation[];
    memories?: MemoryItem[];
  }
): Promise<void> {
  const folders = items.folders ?? [];
  const conversations = items.conversations ?? [];
  const memories = items.memories ?? [];

  if (folders.length > 0) {
    await supabase.from("folders").upsert(
      folders.map((f) => ({
        id: f.id,
        user_id: userId,
        name: f.name,
        color: f.color,
        system_prompt: f.systemPrompt,
        created_at: f.createdAt,
      })),
      { onConflict: "id" }
    );
  }

  if (conversations.length > 0) {
    await supabase.from("conversations").upsert(
      conversations.map((c) => ({
        id: c.id,
        user_id: userId,
        folder_id: c.folderId,
        title: c.title,
        model_id: c.modelId,
        is_pinned: c.isPinned,
        is_archived: c.isArchived,
        last_message_at: c.lastMessageAt,
        created_at: c.createdAt,
      })),
      { onConflict: "id" }
    );

    const allMessages = conversations.flatMap((c) =>
      sortMessagesParentFirst(c.messages).map((m) => ({
        id: m.id,
        conversation_id: c.id,
        user_id: userId,
        parent_id: m.parentId,
        role: m.role,
        content: m.content,
        attachments: m.attachments ?? [],
        citations: m.sources ?? [],
        provider_used: m.providerUsed ?? null,
        model_used: m.modelUsed ?? null,
        reaction: m.reaction ?? null,
        created_at: m.createdAt,
      }))
    );

    if (allMessages.length > 0) {
      await supabase.from("messages").upsert(allMessages, { onConflict: "id" });
    }

    const canvasDocs = conversations
      .map((c) => c.canvas)
      .filter((doc): doc is CanvasDoc => Boolean(doc));

    if (canvasDocs.length > 0) {
      await supabase.from("canvas_documents").upsert(
        canvasDocs.map((doc) => ({
          id: doc.id,
          conversation_id: doc.conversationId,
          user_id: userId,
          title: doc.title,
          doc_type: doc.docType,
          language: doc.language,
          content: doc.content,
          version: doc.version,
          versions: doc.versions,
          updated_at: doc.updatedAt,
        })),
        { onConflict: "id" }
      );
    }
  }

  if (memories.length > 0) {
    await supabase.from("memories").upsert(
      memories.map((m) => ({
        id: m.id,
        user_id: userId,
        content: m.content,
        source_conversation_id: m.sourceConversationId ?? null,
        created_at: m.createdAt,
      })),
      { onConflict: "id" }
    );
  }
}

export async function fetchCloudWorkspace(
  supabase: SupabaseClient
): Promise<{
  folders: FolderProject[];
  conversations: Conversation[];
  memories: MemoryItem[];
} | null> {
  const [convRes, msgRes, folderRes, memRes, canvasRes] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, title, folder_id, model_id, is_pinned, is_archived, last_message_at, created_at")
      .order("last_message_at", { ascending: false }),
    supabase
      .from("messages")
      .select("id, conversation_id, parent_id, role, content, attachments, citations, provider_used, model_used, reaction, created_at")
      .order("created_at", { ascending: true }),
    supabase
      .from("folders")
      .select("id, name, color, system_prompt, created_at")
      .order("created_at", { ascending: true }),
    supabase
      .from("memories")
      .select("id, content, source_conversation_id, created_at")
      .order("created_at", { ascending: false }),
    supabase
      .from("canvas_documents")
      .select("id, conversation_id, title, doc_type, language, content, version, versions, updated_at"),
  ]);

  if (convRes.error) {
    return null;
  }

  const folders: FolderProject[] = (folderRes.data ?? []).map((f) => ({
    id: f.id,
    name: f.name,
    color: f.color,
    systemPrompt: f.system_prompt || "",
    createdAt: f.created_at,
  }));

  const memories: MemoryItem[] = (memRes.data ?? []).map((m) => ({
    id: m.id,
    content: m.content,
    sourceConversationId: m.source_conversation_id ?? undefined,
    createdAt: m.created_at,
  }));

  const msgsByConv = new Map<string, ChatMessage[]>();
  for (const m of msgRes.data ?? []) {
    const list = msgsByConv.get(m.conversation_id) ?? [];
    list.push({
      id: m.id,
      conversationId: m.conversation_id,
      parentId: m.parent_id,
      role: m.role as "user" | "assistant",
      content: m.content,
      attachments: Array.isArray(m.attachments) ? m.attachments : [],
      sources: Array.isArray(m.citations) ? m.citations : [],
      providerUsed: m.provider_used ?? undefined,
      modelUsed: m.model_used ?? undefined,
      reaction: (m.reaction as "like" | "dislike" | null) ?? null,
      createdAt: m.created_at,
    });
    msgsByConv.set(m.conversation_id, list);
  }

  const canvasByConv = new Map<string, CanvasDoc>();
  for (const d of canvasRes.data ?? []) {
    canvasByConv.set(d.conversation_id, {
      id: d.id,
      conversationId: d.conversation_id,
      title: d.title,
      docType: d.doc_type === "code" ? "code" : "markdown",
      language: d.language || "markdown",
      content: d.content,
      version: d.version ?? 1,
      versions: Array.isArray(d.versions) ? d.versions : [],
      updatedAt: d.updated_at,
    });
  }

  const conversations: Conversation[] = (convRes.data ?? []).map((c) => ({
    id: c.id,
    title: c.title,
    folderId: c.folder_id,
    modelId: c.model_id,
    isPinned: c.is_pinned,
    isArchived: c.is_archived,
    activeBranchByParent: {},
    messages: msgsByConv.get(c.id) ?? [],
    canvas: canvasByConv.get(c.id) ?? null,
    lastMessageAt: c.last_message_at,
    createdAt: c.created_at,
  }));

  return { folders, conversations, memories };
}

// ---------- own-auth workspace sync (via Adlix API, session cookie) ----------
// Supabase Auth is off; the browser never talks to Supabase directly.
const apiBase = () => process.env.NEXT_PUBLIC_API_BASE_URL || "";

export async function fetchWorkspaceViaApi(): Promise<{
  folders: FolderProject[];
  conversations: Conversation[];
  memories: MemoryItem[];
} | null> {
  const res = await fetch(`${apiBase()}/api/v1/workspace`, { credentials: "include" });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data?.ok) return null;

  const folders: FolderProject[] = (data.folders ?? []).map((f: any) => ({
    id: f.id, name: f.name, color: f.color,
    systemPrompt: f.system_prompt || "", createdAt: f.created_at,
  }));
  const memories: MemoryItem[] = (data.memories ?? []).map((m: any) => ({
    id: m.id, content: m.content,
    sourceConversationId: m.source_conversation_id ?? undefined,
    createdAt: m.created_at,
  }));
  const msgsByConv = new Map<string, ChatMessage[]>();
  for (const m of data.messages ?? []) {
    const list = msgsByConv.get(m.conversation_id) ?? [];
    list.push({
      id: m.id, conversationId: m.conversation_id, parentId: m.parent_id,
      role: m.role as "user" | "assistant", content: m.content,
      attachments: Array.isArray(m.attachments) ? m.attachments : [],
      sources: Array.isArray(m.citations) ? m.citations : [],
      providerUsed: m.provider_used ?? undefined,
      modelUsed: m.model_used ?? undefined,
      reaction: (m.reaction as "like" | "dislike" | null) ?? null,
      createdAt: m.created_at,
    });
    msgsByConv.set(m.conversation_id, list);
  }
  const canvasByConv = new Map<string, CanvasDoc>();
  for (const d of data.canvas ?? []) {
    canvasByConv.set(d.conversation_id, {
      id: d.id, conversationId: d.conversation_id, title: d.title,
      docType: d.doc_type === "code" ? "code" : "markdown",
      language: d.language || "markdown", content: d.content,
      version: d.version ?? 1,
      versions: Array.isArray(d.versions) ? d.versions : [],
      updatedAt: d.updated_at,
    });
  }
  const conversations: Conversation[] = (data.conversations ?? []).map((c: any) => ({
    id: c.id, title: c.title, folderId: c.folder_id, modelId: c.model_id,
    isPinned: c.is_pinned, isArchived: c.is_archived,
    activeBranchByParent: {},
    messages: msgsByConv.get(c.id) ?? [],
    canvas: canvasByConv.get(c.id) ?? null,
    lastMessageAt: c.last_message_at, createdAt: c.created_at,
  }));
  return { folders, conversations, memories };
}

export async function syncWorkspaceViaApi(items: {
  folders?: FolderProject[];
  conversations?: Conversation[];
  memories?: MemoryItem[];
}): Promise<void> {
  const conversations = items.conversations ?? [];
  const messages = conversations.flatMap((c) =>
    c.messages.map((m) => ({
      ...m,
      attachments: (m.attachments ?? []).map((a: any) => {
        const { dataUrl, extractedText, ...rest } = a ?? {};
        return {
          ...rest,
          extractedText: extractedText
            ? String(extractedText).slice(0, 8000)
            : undefined,
        };
      }),
    }))
  );
  const res = await fetch(`${apiBase()}/api/v1/workspace/sync`, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      folders: items.folders ?? [],
      conversations: conversations.map(({ messages: _m, ...rest }) => rest),
      messages,
      canvas: conversations.map((c) => c.canvas).filter(Boolean),
      memories: items.memories ?? [],
    }),
  }).catch(() => null);
  if (!res || !res.ok) {
    console.warn("[adlix] workspace sync failed", res?.status);
  }
}

export async function deleteWorkspaceViaApi(ids: {
  conversationIds?: string[];
  folderIds?: string[];
  memoryIds?: string[];
}): Promise<void> {
  await fetch(`${apiBase()}/api/v1/workspace/delete`, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ids),
  }).catch(() => {});
}
