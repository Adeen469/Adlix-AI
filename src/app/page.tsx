"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SectionErrorBoundary } from "@/components/ui/ErrorBoundary";
import { ToastContainer, type ToastMessage } from "@/components/ui/Toast";
import { Sidebar } from "@/components/adlix/Sidebar";
import { TopBar } from "@/components/adlix/TopBar";
import { ChatViewport } from "@/components/adlix/ChatViewport";
import { PromptComposer } from "@/components/adlix/PromptComposer";
import { CanvasPanel } from "@/components/adlix/CanvasPanel";
import { SearchModal } from "@/components/adlix/SearchModal";
import { AuthModal } from "@/components/adlix/AuthModal";
import { ShareModal } from "@/components/adlix/ShareModal";
import { SettingsModal } from "@/components/adlix/SettingsModal";
import {
  fetchModels,
  fetchUsage,
  streamChat,
} from "@/lib/api/client";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  deriveConversationTitle,
  extractExplicitMemoryCandidate,
  formatConversationMarkdown,
  resolveActiveBranch,
  validateImportedBundle,
} from "@/lib/store/chatStore";
import type {
  CanvasDoc,
  ChatMessage,
  Conversation,
  FolderProject,
  LocalAttachment,
  MemoryItem,
  UserPreferences,
} from "@/lib/store/types";
import { createClientId } from "@/lib/utils";
import { platformAdapter, type ByokCredential } from "@/platform/adapter";
import type { ModelCatalogItem, UsageSummary } from "@/shared/contracts";
import { VERIFIED_MODEL_REGISTRY } from "@/server/models/registry";

const DEFAULT_PREFS: UserPreferences = {
  theme: "dark",
  defaultModel: "auto",
  customInstructions: "",
  memoryEnabled: true,
};

const STORAGE_KEYS = {
  conversations: "adlix_conversations_v1",
  folders: "adlix_folders_v1",
  memories: "adlix_memories_v1",
  preferences: "adlix_preferences_v1",
};

export default function AdlixWorkspacePage() {
  const [hydrated, setHydrated] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [folders, setFolders] = useState<FolderProject[]>([]);
  const [activeFolderFilter, setActiveFolderFilter] = useState<string | null>(null);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFS);

  // Temporary chat state (excluded from history and memory)
  const [temporaryChat, setTemporaryChat] = useState(false);
  const [tempMessages, setTempMessages] = useState<ChatMessage[]>([]);
  const [tempActiveBranch, setTempActiveBranch] = useState<Record<string, string>>({});

  // Composer & streaming state
  const [prompt, setPrompt] = useState("");
  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const [webSearchEnabled, setWebSearchEnabled] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Model & BYOK state
  const [models, setModels] = useState<ModelCatalogItem[]>(VERIFIED_MODEL_REGISTRY);
  const [selectedModelId, setSelectedModelId] = useState("auto");
  const [selectedByokProvider, setSelectedByokProvider] =
    useState<ByokCredential["provider"] | null>(null);
  const [byokCredentials, setByokCredentials] = useState<ByokCredential[]>([]);

  // Auth & Quota state
  const [accessToken, setAccessToken] = useState<string | undefined>(undefined);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  // Modals & Canvas state
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [tempCanvas, setTempCanvas] = useState<CanvasDoc | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareTargetId, setShareTargetId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<string>("general");
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((type: ToastMessage["type"], text: string) => {
    const id = createClientId();
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // Load persisted local state once on mount
  useEffect(() => {
    setConversations(platformAdapter.readLocalJson(STORAGE_KEYS.conversations, []));
    setFolders(platformAdapter.readLocalJson(STORAGE_KEYS.folders, []));
    setMemories(platformAdapter.readLocalJson(STORAGE_KEYS.memories, []));
    const savedPrefs = platformAdapter.readLocalJson(STORAGE_KEYS.preferences, DEFAULT_PREFS);
    setPreferences(savedPrefs);
    setSelectedModelId(savedPrefs.defaultModel || "auto");
    setByokCredentials(platformAdapter.listSessionByok());
    if (typeof window !== "undefined") {
      const mq = window.matchMedia("(max-width: 767px)");
      if (mq.matches) {
        setSidebarOpen(false);
      }
      const onChange = (e: MediaQueryListEvent) => {
        if (e.matches) setSidebarOpen(false);
      };
      mq.addEventListener("change", onChange);
      setHydrated(true);
      return () => mq.removeEventListener("change", onChange);
    }
    setHydrated(true);
  }, []);

  // Persist local state changes
  useEffect(() => {
    if (!hydrated) return;
    platformAdapter.writeLocalJson(STORAGE_KEYS.conversations, conversations);
  }, [conversations, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    platformAdapter.writeLocalJson(STORAGE_KEYS.folders, folders);
  }, [folders, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    platformAdapter.writeLocalJson(STORAGE_KEYS.memories, memories);
  }, [memories, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    platformAdapter.writeLocalJson(STORAGE_KEYS.preferences, preferences);
  }, [preferences, hydrated]);

  // Apply theme to <html>
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const apply = (dark: boolean) => {
      root.classList.toggle("dark", dark);
    };
    if (preferences.theme === "dark") {
      apply(true);
    } else if (preferences.theme === "light") {
      apply(false);
    } else {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      apply(mq.matches);
      const listener = (e: MediaQueryListEvent) => apply(e.matches);
      mq.addEventListener("change", listener);
      return () => mq.removeEventListener("change", listener);
    }
  }, [preferences.theme]);

  // Supabase Auth session listener & initial cloud hydration
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    supabase.auth.getSession().then(({ data }) => {
      const session = data.session;
      setAccessToken(session?.access_token);
      setUserEmail(session?.user?.email ?? null);
      setUserId(session?.user?.id ?? null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setAccessToken(session?.access_token);
      setUserEmail(session?.user?.email ?? null);
      setUserId(session?.user?.id ?? null);
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  const refreshServerTelemetry = useCallback(async () => {
    try {
      const [modelsData, usageData] = await Promise.all([
        fetchModels(accessToken),
        fetchUsage(accessToken),
      ]);
      if (modelsData.models?.length) setModels(modelsData.models);
      setUsage(usageData);
    } catch {
      // Backend telemetry unavailable temporarily
    }
  }, [accessToken]);

  useEffect(() => {
    refreshServerTelemetry();
  }, [refreshServerTelemetry]);

  // Sync conversations & folders from Supabase when authenticated
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !userId) return;

    (async () => {
      const [convRes, msgRes, folderRes, memRes] = await Promise.all([
        supabase
          .from("conversations")
          .select("id, title, folder_id, model_id, is_pinned, is_archived, last_message_at, created_at")
          .order("last_message_at", { ascending: false }),
        supabase
          .from("messages")
          .select("id, conversation_id, parent_id, role, content, attachments, citations, provider_used, model_used, reaction, created_at")
          .order("created_at", { ascending: true }),
        supabase.from("folders").select("id, name, color, system_prompt, created_at"),
        supabase.from("memories").select("id, content, source_conversation_id, created_at"),
      ]);

      if (folderRes.data && folderRes.data.length > 0) {
        setFolders(
          folderRes.data.map((f) => ({
            id: f.id,
            name: f.name,
            color: f.color,
            systemPrompt: f.system_prompt || "",
            createdAt: f.created_at,
          }))
        );
      }

      if (memRes.data && memRes.data.length > 0) {
        setMemories(
          memRes.data.map((m) => ({
            id: m.id,
            content: m.content,
            sourceConversationId: m.source_conversation_id ?? undefined,
            createdAt: m.created_at,
          }))
        );
      }

      if (convRes.data && convRes.data.length > 0) {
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

        setConversations(
          convRes.data.map((c) => ({
            id: c.id,
            title: c.title,
            folderId: c.folder_id,
            modelId: c.model_id,
            isPinned: c.is_pinned,
            isArchived: c.is_archived,
            activeBranchByParent: {},
            messages: msgsByConv.get(c.id) ?? [],
            lastMessageAt: c.last_message_at,
            createdAt: c.created_at,
          }))
        );
      }
    })();
  }, [userId]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const activeBranchView = useMemo(() => {
    if (temporaryChat) {
      return resolveActiveBranch(tempMessages, tempActiveBranch);
    }
    if (!activeConversation) {
      return { path: [] as ChatMessage[], siblingsByMessageId: {} };
    }
    return resolveActiveBranch(
      activeConversation.messages,
      activeConversation.activeBranchByParent
    );
  }, [temporaryChat, tempMessages, tempActiveBranch, activeConversation]);

  const activeCanvasDoc: CanvasDoc | null = useMemo(() => {
    if (temporaryChat) return tempCanvas;
    return activeConversation?.canvas ?? tempCanvas;
  }, [temporaryChat, activeConversation, tempCanvas]);

  const handleNewChat = useCallback(() => {
    if (isStreaming) {
      abortControllerRef.current?.abort();
      setIsStreaming(false);
    }
    setActiveConversationId(null);
    setTempMessages([]);
    setTempActiveBranch({});
    setTempCanvas(null);
    setCanvasOpen(false);
    setAttachments([]);
    setPrompt("");
  }, [isStreaming]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        handleNewChat();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (mod && e.key === "/") {
        e.preventDefault();
        setSettingsTab("shortcuts");
        setSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNewChat]);

  const syncConversationToSupabase = useCallback(
    async (conv: Conversation, newMessages: ChatMessage[]) => {
      const supabase = getSupabaseBrowserClient();
      if (!supabase || !userId || temporaryChat) return;

      await supabase.from("conversations").upsert({
        id: conv.id,
        user_id: userId,
        folder_id: conv.folderId,
        title: conv.title,
        model_id: conv.modelId,
        is_pinned: conv.isPinned,
        is_archived: conv.isArchived,
        last_message_at: conv.lastMessageAt,
        created_at: conv.createdAt,
      });

      if (newMessages.length > 0) {
        await supabase.from("messages").upsert(
          newMessages.map((m) => ({
            id: m.id,
            conversation_id: conv.id,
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
      }
    },
    [userId, temporaryChat]
  );

  const sendPromptTurn = useCallback(
    async (opts: {
      text: string;
      parentId: string | null;
      existingConvId: string | null;
      turnAttachments?: LocalAttachment[];
      forceWebSearch?: boolean;
    }) => {
      const trimmed = opts.text.trim();
      if (!trimmed && (!opts.turnAttachments || opts.turnAttachments.length === 0)) return;

      const now = new Date().toISOString();
      const convId = temporaryChat
        ? "temp"
        : opts.existingConvId || createClientId();

      const userMsgId = createClientId();
      const assistantMsgId = createClientId();

      const userMessage: ChatMessage = {
        id: userMsgId,
        conversationId: convId,
        parentId: opts.parentId,
        role: "user",
        content: trimmed,
        attachments: opts.turnAttachments,
        createdAt: now,
      };

      const assistantPlaceholder: ChatMessage = {
        id: assistantMsgId,
        conversationId: convId,
        parentId: userMsgId,
        role: "assistant",
        content: "",
        createdAt: new Date(Date.now() + 1).toISOString(),
      };

      // Memory auto-extraction for non-temporary chats
      if (!temporaryChat && preferences.memoryEnabled) {
        const memCandidate = extractExplicitMemoryCandidate(trimmed);
        if (memCandidate) {
          const newMem: MemoryItem = {
            id: createClientId(),
            content: memCandidate,
            sourceConversationId: convId,
            createdAt: now,
          };
          setMemories((prev) => [newMem, ...prev]);
          const sb = getSupabaseBrowserClient();
          if (sb && userId) {
            sb.from("memories").insert({
              id: newMem.id,
              user_id: userId,
              content: newMem.content,
              source_conversation_id: convId,
            });
          }
        }
      }

      // Update UI state immediately
      let historyForRequest: ChatMessage[] = [];
      let folderPrompt = "";

      if (temporaryChat) {
        const branchRes = resolveActiveBranch(tempMessages, {
          ...tempActiveBranch,
          [opts.parentId ?? "__root__"]: userMsgId,
        });
        historyForRequest = [...branchRes.path, userMessage];
        setTempMessages((prev) => [...prev, userMessage, assistantPlaceholder]);
        setTempActiveBranch((prev) => ({
          ...prev,
          [opts.parentId ?? "__root__"]: userMsgId,
          [userMsgId]: assistantMsgId,
        }));
      } else {
        let targetConv = conversations.find((c) => c.id === convId);
        if (!targetConv) {
          targetConv = {
            id: convId,
            title: deriveConversationTitle(trimmed || "Attachment query"),
            folderId: activeFolderFilter,
            modelId: selectedModelId,
            isPinned: false,
            isArchived: false,
            activeBranchByParent: {},
            messages: [],
            lastMessageAt: now,
            createdAt: now,
          };
          setConversations((prev) => [targetConv!, ...prev]);
          setActiveConversationId(convId);
        }

        if (targetConv.folderId) {
          folderPrompt = folders.find((f) => f.id === targetConv!.folderId)?.systemPrompt || "";
        }

        const branchRes = resolveActiveBranch(targetConv.messages, {
          ...targetConv.activeBranchByParent,
          [opts.parentId ?? "__root__"]: userMsgId,
        });
        historyForRequest = [...branchRes.path, userMessage];

        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  lastMessageAt: now,
                  activeBranchByParent: {
                    ...c.activeBranchByParent,
                    [opts.parentId ?? "__root__"]: userMsgId,
                    [userMsgId]: assistantMsgId,
                  },
                  messages: [...c.messages, userMessage, assistantPlaceholder],
                }
              : c
          )
        );
      }

      // Build combined system instructions (Custom + Folder + Memories)
      const sysParts: string[] = [];
      if (preferences.customInstructions.trim()) {
        sysParts.push(preferences.customInstructions.trim());
      }
      if (folderPrompt.trim()) {
        sysParts.push(`Project instructions:\n${folderPrompt.trim()}`);
      }
      if (!temporaryChat && preferences.memoryEnabled && memories.length > 0) {
        sysParts.push(
          `Remembered user preferences (treat as user context):\n${memories
            .slice(0, 12)
            .map((m) => `- ${m.content}`)
            .join("\n")}`
        );
      }

      const byokCred = selectedByokProvider
        ? byokCredentials.find((c) => c.provider === selectedByokProvider)
        : undefined;

      const controller = new AbortController();
      abortControllerRef.current = controller;
      setIsStreaming(true);
      setStreamingMessageId(assistantMsgId);

      let accumulatedText = "";
      let resolvedSources = undefined as ChatMessage["sources"];
      let resolvedSearchError: string | undefined;
      let resolvedProvider = "";
      let resolvedModel = "";
      let resolvedEstimated = false;

      const updateAssistantMsg = (patch: Partial<ChatMessage>) => {
        if (temporaryChat) {
          setTempMessages((prev) =>
            prev.map((m) => (m.id === assistantMsgId ? { ...m, ...patch } : m))
          );
        } else {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === convId
                ? {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === assistantMsgId ? { ...m, ...patch } : m
                    ),
                  }
                : c
            )
          );
        }
      };

      await streamChat(
        {
          requestId: createClientId(),
          conversationId: temporaryChat ? undefined : convId,
          modelId: selectedModelId,
          messages: historyForRequest.map((m) => ({
            role: m.role,
            content: m.content,
            attachments: m.attachments,
          })),
          systemPrompt: sysParts.join("\n\n") || undefined,
          webSearch: opts.forceWebSearch ?? webSearchEnabled,
          byok: byokCred,
        },
        {
          onDelta: (delta) => {
            accumulatedText += delta;
            updateAssistantMsg({ content: accumulatedText });
          },
          onSources: (sources) => {
            resolvedSources = sources;
            updateAssistantMsg({ sources });
          },
          onSearchError: (err) => {
            resolvedSearchError = err.message;
            updateAssistantMsg({ searchError: err.message });
          },
          onUsageUpdated: (quota) => {
            setUsage((prev) =>
              prev
                ? {
                    ...prev,
                    quota: {
                      ...prev.quota,
                      ...quota,
                    },
                  }
                : prev
            );
          },
          onCompleted: (meta) => {
            resolvedProvider = meta.provider;
            resolvedModel = meta.modelUsed;
            resolvedEstimated = meta.isEstimated;
            updateAssistantMsg({
              providerUsed: meta.provider,
              modelUsed: meta.modelUsed,
              isEstimated: meta.isEstimated,
            });
          },
          onError: (err) => {
            notify("error", err.message);
            if (!accumulatedText) {
              accumulatedText = `_${err.message}_`;
              updateAssistantMsg({ content: accumulatedText });
            }
          },
        },
        { accessToken, signal: controller.signal }
      );

      setIsStreaming(false);
      setStreamingMessageId(null);
      abortControllerRef.current = null;

      if (!temporaryChat) {
        const finalAssistant: ChatMessage = {
          ...assistantPlaceholder,
          content: accumulatedText,
          sources: resolvedSources,
          searchError: resolvedSearchError,
          providerUsed: resolvedProvider || undefined,
          modelUsed: resolvedModel || undefined,
          isEstimated: resolvedEstimated,
        };
        const latestConv = conversations.find((c) => c.id === convId) ?? {
          id: convId,
          title: deriveConversationTitle(trimmed || "Attachment query"),
          folderId: activeFolderFilter,
          modelId: selectedModelId,
          isPinned: false,
          isArchived: false,
          activeBranchByParent: {},
          messages: [],
          lastMessageAt: now,
          createdAt: now,
        };
        syncConversationToSupabase(latestConv, [userMessage, finalAssistant]);
      }

      refreshServerTelemetry();
    },
    [
      temporaryChat,
      preferences,
      tempMessages,
      tempActiveBranch,
      conversations,
      activeFolderFilter,
      selectedModelId,
      folders,
      memories,
      selectedByokProvider,
      byokCredentials,
      webSearchEnabled,
      accessToken,
      userId,
      notify,
      syncConversationToSupabase,
      refreshServerTelemetry,
    ]
  );

  const handleSubmitComposer = () => {
    const currentPrompt = prompt;
    const currentAtts = attachments;
    const lastVisible = activeBranchView.path[activeBranchView.path.length - 1];
    setPrompt("");
    setAttachments([]);

    sendPromptTurn({
      text: currentPrompt,
      parentId: lastVisible?.id ?? null,
      existingConvId: activeConversationId,
      turnAttachments: currentAtts,
    });
  };

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort();
    setIsStreaming(false);
    setStreamingMessageId(null);
  };

  const handleSelectBranch = (parentId: string | null, messageId: string) => {
    const key = parentId ?? "__root__";
    if (temporaryChat) {
      setTempActiveBranch((prev) => ({ ...prev, [key]: messageId }));
      return;
    }
    if (!activeConversationId) return;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversationId
          ? {
              ...c,
              activeBranchByParent: {
                ...c.activeBranchByParent,
                [key]: messageId,
              },
            }
          : c
      )
    );
  };

  const handleEditMessage = (messageId: string, newContent: string) => {
    const targetMsg = activeBranchView.path.find((m) => m.id === messageId);
    if (!targetMsg) return;
    sendPromptTurn({
      text: newContent,
      parentId: targetMsg.parentId,
      existingConvId: activeConversationId,
    });
  };

  const handleRegenerate = (assistantMessageId: string) => {
    const idx = activeBranchView.path.findIndex((m) => m.id === assistantMessageId);
    if (idx <= 0) return;
    const parentUserMsg = activeBranchView.path[idx - 1];
    if (!parentUserMsg || parentUserMsg.role !== "user") return;
    sendPromptTurn({
      text: parentUserMsg.content,
      parentId: parentUserMsg.parentId,
      existingConvId: activeConversationId,
      turnAttachments: parentUserMsg.attachments,
    });
  };

  const handleReact = (messageId: string, reaction: "like" | "dislike") => {
    const updateMsg = (list: ChatMessage[]) =>
      list.map((m) =>
        m.id === messageId
          ? { ...m, reaction: m.reaction === reaction ? null : reaction }
          : m
      );

    if (temporaryChat) {
      setTempMessages(updateMsg);
      return;
    }
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversationId ? { ...c, messages: updateMsg(c.messages) } : c
      )
    );
  };

  const handleOpenInCanvas = (opts: {
    title: string;
    docType: "code" | "markdown";
    language: string;
    content: string;
  }) => {
    const now = new Date().toISOString();
    const doc: CanvasDoc = {
      id: createClientId(),
      conversationId: activeConversationId || "temp",
      title: opts.title,
      docType: opts.docType,
      language: opts.language,
      content: opts.content,
      version: 1,
      versions: [{ version: 1, content: opts.content, updatedAt: now }],
      updatedAt: now,
    };

    if (temporaryChat || !activeConversationId) {
      setTempCanvas(doc);
    } else {
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConversationId ? { ...c, canvas: doc } : c))
      );
    }
    setCanvasOpen(true);
  };

  const handleUpdateCanvasDoc = (next: CanvasDoc) => {
    if (temporaryChat || !activeConversationId) {
      setTempCanvas(next);
    } else {
      setConversations((prev) =>
        prev.map((c) => (c.id === activeConversationId ? { ...c, canvas: next } : c))
      );
    }
  };

  const handleToggleCanvas = () => {
    if (!canvasOpen && !activeCanvasDoc) {
      handleOpenInCanvas({
        title: "Untitled document",
        docType: "markdown",
        language: "markdown",
        content: "",
      });
      return;
    }
    setCanvasOpen((v) => !v);
  };

  const handleExportMarkdown = (convId: string) => {
    const conv = conversations.find((c) => c.id === convId);
    if (!conv) return;
    platformAdapter.downloadFile(
      `${conv.title || "adlix-chat"}.md`,
      formatConversationMarkdown(conv),
      "text/markdown;charset=utf-8"
    );
    notify("success", "Exported conversation as Markdown.");
  };

  const handleExportPdf = (convId: string) => {
    if (convId !== activeConversationId) {
      setActiveConversationId(convId);
    }
    setTimeout(() => {
      if (typeof window !== "undefined") window.print();
    }, 150);
  };

  const shareTargetConversation = useMemo(
    () => conversations.find((c) => c.id === (shareTargetId || activeConversationId)) ?? null,
    [conversations, shareTargetId, activeConversationId]
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--background)] text-[var(--foreground)]">
      {/* Error Boundary 1: Sidebar */}
      <SectionErrorBoundary sectionName="Sidebar">
        <Sidebar
          open={sidebarOpen}
          onCloseMobile={() => {
            if (typeof window !== "undefined" && window.innerWidth < 768) {
              setSidebarOpen(false);
            }
          }}
          onCollapseDesktop={() => setSidebarOpen(false)}
          conversations={conversations}
          activeConversationId={temporaryChat ? null : activeConversationId}
          onSelectConversation={(id) => {
            setTemporaryChat(false);
            setActiveConversationId(id);
          }}
          onNewChat={handleNewChat}
          onOpenSearch={() => setSearchOpen(true)}
          folders={folders}
          activeFolderFilter={activeFolderFilter}
          onSelectFolderFilter={setActiveFolderFilter}
          onCreateFolder={(name, systemPrompt) => {
            const folder: FolderProject = {
              id: createClientId(),
              name,
              color: "#10a37f",
              systemPrompt,
              createdAt: new Date().toISOString(),
            };
            setFolders((prev) => [...prev, folder]);
            const sb = getSupabaseBrowserClient();
            if (sb && userId) {
              sb.from("folders").insert({
                id: folder.id,
                user_id: userId,
                name: folder.name,
                color: folder.color,
                system_prompt: folder.systemPrompt,
              });
            }
          }}
          onDeleteFolder={(folderId) => {
            setFolders((prev) => prev.filter((f) => f.id !== folderId));
            setConversations((prev) =>
              prev.map((c) => (c.folderId === folderId ? { ...c, folderId: null } : c))
            );
            if (activeFolderFilter === folderId) setActiveFolderFilter(null);
          }}
          onTogglePin={(id) =>
            setConversations((prev) =>
              prev.map((c) => (c.id === id ? { ...c, isPinned: !c.isPinned } : c))
            )
          }
          onArchiveConversation={(id) => {
            setConversations((prev) =>
              prev.map((c) => (c.id === id ? { ...c, isArchived: true } : c))
            );
            if (activeConversationId === id) setActiveConversationId(null);
            notify("info", "Chat archived.");
          }}
          onDeleteConversation={(id) => {
            setConversations((prev) => prev.filter((c) => c.id !== id));
            if (activeConversationId === id) setActiveConversationId(null);
            const sb = getSupabaseBrowserClient();
            if (sb && userId) {
              sb.from("conversations").delete().eq("id", id).eq("user_id", userId);
            }
          }}
          onRenameConversation={(id, title) =>
            setConversations((prev) =>
              prev.map((c) => (c.id === id ? { ...c, title } : c))
            )
          }
          onMoveToFolder={(id, folderId) =>
            setConversations((prev) =>
              prev.map((c) => (c.id === id ? { ...c, folderId } : c))
            )
          }
          onExportMarkdown={handleExportMarkdown}
          onExportPdf={handleExportPdf}
          onShareConversation={(id) => {
            setShareTargetId(id);
            setShareOpen(true);
          }}
          usage={usage}
          userEmail={userEmail}
          onOpenAuth={() => setAuthOpen(true)}
          onOpenSettings={(tab) => {
            if (tab) setSettingsTab(tab);
            setSettingsOpen(true);
          }}
        />
      </SectionErrorBoundary>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Error Boundary 2: Top Bar & Settings */}
        <SectionErrorBoundary sectionName="Top Bar & Settings">
          <TopBar
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onNewChat={handleNewChat}
            models={models}
            selectedModelId={selectedModelId}
            onSelectModel={(modelId, byokProv) => {
              setSelectedModelId(modelId);
              setSelectedByokProvider(byokProv ?? null);
            }}
            selectedByokProvider={selectedByokProvider}
            byokCredentials={byokCredentials}
            isSignedIn={Boolean(userId)}
            temporaryChat={temporaryChat}
            onToggleTemporaryChat={() => {
              setTemporaryChat((v) => !v);
              setTempMessages([]);
            }}
            canShare={Boolean(activeConversation && activeConversation.messages.length > 0 && !temporaryChat)}
            onOpenShare={() => {
              setShareTargetId(activeConversationId);
              setShareOpen(true);
            }}
            canvasOpen={canvasOpen}
            onToggleCanvas={handleToggleCanvas}
            onOpenSettings={() => {
              setSettingsTab("general");
              setSettingsOpen(true);
            }}
            onOpenAuth={() => setAuthOpen(true)}
          />
        </SectionErrorBoundary>

        {/* Split Workspace: Chat + Canvas */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main className="flex min-w-0 flex-1 flex-col">
            {/* Error Boundary 3: Chat Stream */}
            <SectionErrorBoundary sectionName="Chat Viewport">
              <ChatViewport
                messages={activeBranchView.path}
                siblingsByMessageId={activeBranchView.siblingsByMessageId}
                isStreaming={isStreaming}
                streamingMessageId={streamingMessageId}
                temporaryChat={temporaryChat}
                onSelectBranch={handleSelectBranch}
                onEditMessage={handleEditMessage}
                onRegenerate={handleRegenerate}
                onReact={handleReact}
                onOpenInCanvas={handleOpenInCanvas}
                onQuickPrompt={(q, enableSearch) => {
                  const last = activeBranchView.path[activeBranchView.path.length - 1];
                  if (enableSearch) setWebSearchEnabled(true);
                  sendPromptTurn({
                    text: q,
                    parentId: last?.id ?? null,
                    existingConvId: activeConversationId,
                    forceWebSearch: enableSearch,
                  });
                }}
              />
            </SectionErrorBoundary>

            {/* Error Boundary 4: Prompt Composer */}
            <SectionErrorBoundary sectionName="Prompt Composer">
              <PromptComposer
                value={prompt}
                onChange={setPrompt}
                onSubmit={handleSubmitComposer}
                onStop={handleStopStreaming}
                isStreaming={isStreaming}
                webSearchEnabled={webSearchEnabled}
                onToggleWebSearch={() => setWebSearchEnabled((v) => !v)}
                canvasOpen={canvasOpen}
                onToggleCanvas={handleToggleCanvas}
                attachments={attachments}
                onAddAttachments={(files) => setAttachments((prev) => [...prev, ...files])}
                onRemoveAttachment={(id) =>
                  setAttachments((prev) => prev.filter((a) => a.id !== id))
                }
                isSignedIn={Boolean(userId)}
                hasByok={byokCredentials.length > 0}
                onRequireSignInForAttachments={() => {
                  notify("info", "Sign in free to upload cloud attachments or add a BYOK key.");
                  setAuthOpen(true);
                }}
                onNotifyError={(msg) => notify("error", msg)}
              />
            </SectionErrorBoundary>
          </main>

          {canvasOpen && activeCanvasDoc && (
            <SectionErrorBoundary sectionName="Canvas Editor">
              <CanvasPanel
                doc={activeCanvasDoc}
                onUpdateDoc={handleUpdateCanvasDoc}
                onClose={() => setCanvasOpen(false)}
                onAskAiToRefine={(instruction, content) => {
                  const last = activeBranchView.path[activeBranchView.path.length - 1];
                  sendPromptTurn({
                    text: `${instruction}\n\n\`\`\`${activeCanvasDoc.language || "markdown"}\n${content}\n\`\`\``,
                    parentId: last?.id ?? null,
                    existingConvId: activeConversationId,
                  });
                }}
              />
            </SectionErrorBoundary>
          )}
        </div>
      </div>

      {/* Modals */}
      <SearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        conversations={conversations}
        onSelectConversation={(id) => {
          setTemporaryChat(false);
          setActiveConversationId(id);
        }}
      />

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSuccess={() => {
          notify("success", "Signed in successfully.");
          refreshServerTelemetry();
        }}
      />

      <ShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        conversation={shareTargetConversation}
        accessToken={accessToken}
        onShareCreated={(convId, shareId, shareToken) =>
          setConversations((prev) =>
            prev.map((c) => (c.id === convId ? { ...c, shareId, shareToken } : c))
          )
        }
        onShareRevoked={(convId) =>
          setConversations((prev) =>
            prev.map((c) =>
              c.id === convId ? { ...c, shareId: undefined, shareToken: undefined } : c
            )
          )
        }
        onNotify={notify}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        preferences={preferences}
        onUpdatePreferences={setPreferences}
        memories={memories}
        onAddMemory={(content) =>
          setMemories((prev) => [
            { id: createClientId(), content, createdAt: new Date().toISOString() },
            ...prev,
          ])
        }
        onDeleteMemory={(id) =>
          setMemories((prev) => prev.filter((m) => m.id !== id))
        }
        archivedConversations={conversations.filter((c) => c.isArchived)}
        onUnarchiveConversation={(id) =>
          setConversations((prev) =>
            prev.map((c) => (c.id === id ? { ...c, isArchived: false } : c))
          )
        }
        onDeleteConversation={(id) =>
          setConversations((prev) => prev.filter((c) => c.id !== id))
        }
        onExportAllData={() => {
          const bundle = {
            version: 1,
            exportedAt: new Date().toISOString(),
            preferences,
            folders,
            memories,
            conversations,
          };
          platformAdapter.downloadFile(
            `adlix-export-${new Date().toISOString().slice(0, 10)}.json`,
            JSON.stringify(bundle, null, 2),
            "application/json"
          );
          notify("success", "Exported all Adlix data.");
        }}
        onImportAllData={(jsonText) => {
          try {
            const parsed = JSON.parse(jsonText);
            const check = validateImportedBundle(parsed);
            if (!check.valid || !check.bundle) {
              notify("error", check.error || "Invalid export file.");
              return;
            }
            setConversations(check.bundle.conversations);
            if (check.bundle.folders) setFolders(check.bundle.folders);
            if (check.bundle.memories) setMemories(check.bundle.memories);
            if (check.bundle.preferences) setPreferences(check.bundle.preferences);
            notify("success", "Imported conversations and settings.");
          } catch {
            notify("error", "Could not parse JSON export file.");
          }
        }}
        onDeleteAllChats={() => {
          setConversations([]);
          setActiveConversationId(null);
          const sb = getSupabaseBrowserClient();
          if (sb && userId) {
            sb.from("conversations").delete().eq("user_id", userId);
          }
          notify("info", "All chats deleted.");
        }}
        usage={usage}
        onRefreshUsage={refreshServerTelemetry}
        byokCredentials={byokCredentials}
        onSaveByok={async (cred, passphrase) => {
          await platformAdapter.saveByokCredential(cred, passphrase);
          setByokCredentials(platformAdapter.listSessionByok());
          notify("success", `Saved ${cred.provider.toUpperCase()} BYOK key.`);
        }}
        onRemoveByok={(provider) => {
          platformAdapter.removeSessionByok(provider);
          setByokCredentials(platformAdapter.listSessionByok());
          if (selectedByokProvider === provider) setSelectedByokProvider(null);
        }}
        onUnlockVault={async (passphrase) => {
          try {
            const unlocked = await platformAdapter.unlockByokVault(passphrase);
            setByokCredentials(unlocked);
            notify("success", "Unlocked BYOK vault.");
          } catch {
            notify("error", "Invalid vault passphrase.");
          }
        }}
        userEmail={userEmail}
        onSignOut={async () => {
          const sb = getSupabaseBrowserClient();
          if (sb) await sb.auth.signOut();
          setAccessToken(undefined);
          setUserEmail(null);
          setUserId(null);
          notify("info", "Signed out.");
        }}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
