"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import { SectionErrorBoundary } from "@/components/ui/ErrorBoundary";
import { ToastContainer, type ToastMessage } from "@/components/ui/Toast";
import { TooltipProvider } from "@/components/ui/Tooltip";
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
import type { User } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  deriveProfileFromUser,
  fetchCloudWorkspace,
  mergeCloudAndGuestWorkspace,
  uploadWorkspaceItemsToSupabase,
  upsertAndLoadUserProfile,
} from "@/lib/supabase/sync";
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
  deriveConversationTitle,
  duplicateConversation,
  extractExplicitMemoryCandidate,
  formatConversationMarkdown,
  formatQuotaDisplay,
  normalizeUsageSummary,
  reconcileCloudConversations,
  resolveActiveBranch,
  SIDEBAR_WIDTH_BOUNDS,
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
  sidebarOpen: "adlix_sidebar_open_v1",
  sidebarWidth: "adlix_sidebar_width_v1",
  canvasWidth: "adlix_canvas_width_v1",
  syncedUserId: "adlix_synced_user_id_v1",
  usage: "adlix_usage_v1",
};

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

function hasStoredSupabaseSessionHint(syncedUserId: string | null): boolean {
  if (syncedUserId) return true;
  if (typeof window === "undefined") return false;
  try {
    if (window.location.search.includes("code=")) return true;
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        const raw = window.localStorage.getItem(key);
        if (raw && raw.includes("access_token")) return true;
      }
    }
  } catch {
    // ignore storage access issues
  }
  return false;
}

export default function AdlixWorkspacePage() {
  const [hydrated, setHydrated] = useState(false);
  const [hasInitialLoadFinished, setHasInitialLoadFinished] = useState(false);
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState<number>(SIDEBAR_WIDTH_BOUNDS.default);
  const [canvasWidth, setCanvasWidth] = useState<number>(CANVAS_WIDTH_BOUNDS.default);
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
  const [userDisplayName, setUserDisplayName] = useState<string | null>(null);
  const [userAvatarUrl, setUserAvatarUrl] = useState<string | null>(null);
  const [authInitialError, setAuthInitialError] = useState("");
  const [authChecked, setAuthChecked] = useState(false);
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  const authUserRef = useRef<User | null>(null);
  const conversationsRef = useRef<Conversation[]>([]);
  const foldersRef = useRef<FolderProject[]>([]);
  const memoriesRef = useRef<MemoryItem[]>([]);
  const activeConversationIdRef = useRef<string | null>(null);
  const prevGuestLimitReachedRef = useRef<boolean | null>(null);
  const isCloudSyncingRef = useRef(false);
  const pendingConvOpsRef = useRef(createPendingConversationOps());

  conversationsRef.current = conversations;
  foldersRef.current = folders;
  memoriesRef.current = memories;
  activeConversationIdRef.current = activeConversationId;

  const updateConversations = useCallback(
    (updater: (prev: Conversation[]) => Conversation[]) => {
      setConversations((prev) => {
        const next = updater(prev);
        platformAdapter.writeLocalJson(STORAGE_KEYS.conversations, next);
        return next;
      });
    },
    []
  );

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

  // Load persisted local state synchronously before first paint (instant history on refresh)
  useIsomorphicLayoutEffect(() => {
    const cachedConversations = platformAdapter.readLocalJson<Conversation[]>(
      STORAGE_KEYS.conversations,
      []
    );
    setConversations(cachedConversations);
    setFolders(platformAdapter.readLocalJson(STORAGE_KEYS.folders, []));
    setMemories(platformAdapter.readLocalJson(STORAGE_KEYS.memories, []));
    const savedPrefs = platformAdapter.readLocalJson(STORAGE_KEYS.preferences, DEFAULT_PREFS);
    setPreferences(savedPrefs);
    setSelectedModelId(savedPrefs.defaultModel || "auto");
    setByokCredentials(platformAdapter.listSessionByok());
    const cachedUsage = platformAdapter.readLocalJson<unknown>(STORAGE_KEYS.usage, null);
    setUsage(cachedUsage ? normalizeUsageSummary(cachedUsage, "guest") : createDefaultGuestUsage());

    const syncedUser = platformAdapter.readLocalJson<string | null>(
      STORAGE_KEYS.syncedUserId,
      null
    );
    const supabaseConfigured = Boolean(getSupabaseBrowserClient());
    if (!supabaseConfigured || !hasStoredSupabaseSessionHint(syncedUser)) {
      // Guest or unauthenticated mode: history is strictly local, zero network wait
      setHasInitialLoadFinished(true);
    }

    if (typeof window !== "undefined") {
      const vw = window.innerWidth;
      const savedSidebarWidth = platformAdapter.readLocalJson<number>(
        STORAGE_KEYS.sidebarWidth,
        SIDEBAR_WIDTH_BOUNDS.default
      );
      const savedCanvasWidth = platformAdapter.readLocalJson<number>(
        STORAGE_KEYS.canvasWidth,
        CANVAS_WIDTH_BOUNDS.default
      );
      setSidebarWidth(clampSidebarWidth(savedSidebarWidth, vw, 0));
      setCanvasWidth(clampCanvasWidth(savedCanvasWidth, vw, 0));

      const mq = window.matchMedia("(max-width: 1023px)");
      if (mq.matches) {
        setSidebarOpen(false);
      } else {
        const savedSidebarOpen = platformAdapter.readLocalJson<boolean>(
          STORAGE_KEYS.sidebarOpen,
          true
        );
        setSidebarOpen(savedSidebarOpen);
      }
      const onChange = (e: MediaQueryListEvent) => {
        if (e.matches) {
          setSidebarOpen(false);
        } else {
          const savedSidebarOpen = platformAdapter.readLocalJson<boolean>(
            STORAGE_KEYS.sidebarOpen,
            true
          );
          setSidebarOpen(savedSidebarOpen);
        }
      };
      mq.addEventListener("change", onChange);
      setHydrated(true);
      return () => mq.removeEventListener("change", onChange);
    }
    setHydrated(true);
  }, []);

  // Keep dragged sidebar/canvas widths within viewport bounds on resize or toggle
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    const enforceBounds = () => {
      const vw = window.innerWidth;
      const desktopSidebarVisible = sidebarOpen && vw >= 1024;
      setSidebarWidth((prev) => {
        const next = clampSidebarWidth(prev, vw, canvasOpen ? canvasWidth : 0);
        return next === prev ? prev : next;
      });
      setCanvasWidth((prev) => {
        const next = clampCanvasWidth(prev, vw, desktopSidebarVisible ? sidebarWidth : 0);
        return next === prev ? prev : next;
      });
    };
    enforceBounds();
    window.addEventListener("resize", enforceBounds);
    return () => window.removeEventListener("resize", enforceBounds);
  }, [hydrated, sidebarOpen, canvasOpen, sidebarWidth, canvasWidth]);

  // Persist local state changes synchronously on commit
  useIsomorphicLayoutEffect(() => {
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

  useEffect(() => {
    if (!hydrated) return;
    if (typeof window !== "undefined" && window.innerWidth >= 1024) {
      platformAdapter.writeLocalJson(STORAGE_KEYS.sidebarOpen, sidebarOpen);
    }
  }, [sidebarOpen, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    platformAdapter.writeLocalJson(STORAGE_KEYS.sidebarWidth, sidebarWidth);
  }, [sidebarWidth, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    platformAdapter.writeLocalJson(STORAGE_KEYS.canvasWidth, canvasWidth);
  }, [canvasWidth, hydrated]);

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




  // Settings URL sync: /?settings=<tab>
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tab = params.get("settings");
    if (tab !== null) {
      if (tab) setSettingsTab(tab);
      setSettingsOpen(true);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (settingsOpen) {
      window.history.replaceState({}, "", `${window.location.pathname}?settings=${settingsTab}`);
    } else if (new URLSearchParams(window.location.search).has("settings")) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [settingsOpen, settingsTab]);

  // Deep link: /?login, /?register, /?forgot opens the auth card
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.has("login") || params.has("register") || params.has("forgot")) {
      setAuthOpen(true);
    }
  }, []);

  // Own Adlix session (email/password + Google) — UI identity source
  useEffect(() => {
    let cancelled = false;
    const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "";
    fetch(`${apiBase}/api/v1/auth/me`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        setAuthChecked(true);
        if (!data?.user) return;
        setUserEmail(data.user.email || null);
        setUserId(data.user.id || null);
        setUserDisplayName(data.user.display_name || null);
        setUserAvatarUrl(data.user.avatar || null);
        setAuthInitialError("");
        setAuthOpen(false);
      })
      .catch(() => { if (!cancelled) setAuthChecked(true); });
    return () => {
      cancelled = true;
    };
  }, []);

  // Supabase Auth session listener & initial cloud hydration
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    const applySessionUser = (user: User | null, token?: string) => {
      authUserRef.current = user;
      setAccessToken(token);
      if (user) {
        const derived = deriveProfileFromUser(user);
        setUserEmail(derived.email);
        setUserId(user.id);
        setUserDisplayName(derived.displayName);
        setUserAvatarUrl(derived.avatarUrl);
        setAuthInitialError("");
        setAuthOpen(false);
      } else {
        setUserEmail(null);
        setUserId(null);
        setUserDisplayName(null);
        setUserAvatarUrl(null);
      }
    };

    supabase.auth
      .getSession()
      .then(({ data }) => {
        const session = data.session;
        applySessionUser(session?.user ?? null, session?.access_token);
        if (!session?.user) {
          setHasInitialLoadFinished(true);
        }

        if (typeof window !== "undefined") {
          const params = new URLSearchParams(window.location.search);
          const oauthErr = params.get("error_description") || params.get("error");
          if (oauthErr) {
            setAuthInitialError(oauthErr);
            setAuthOpen(true);
          }
          if (params.has("code") || params.has("error") || params.has("error_description")) {
            window.history.replaceState({}, "", window.location.pathname);
          }
        }
      })
      .catch(() => {
        setHasInitialLoadFinished(true);
      });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      applySessionUser(session?.user ?? null, session?.access_token);
      if (session?.user && typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        if (params.has("code")) {
          window.history.replaceState({}, "", window.location.pathname);
        }
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  const refreshServerTelemetry = useCallback(async () => {
    const [modelsRes, usageRes] = await Promise.allSettled([
      fetchModels(accessToken),
      fetchUsage(accessToken),
    ]);

    if (modelsRes.status === "fulfilled" && modelsRes.value.models?.length) {
      setModels(modelsRes.value.models);
    }

    if (usageRes.status === "fulfilled") {
      const normalized = normalizeUsageSummary(
        usageRes.value,
        userId ? "free" : "guest"
      );
      setUsage((prev) => {
        if (!userId) {
          const cached = platformAdapter.readLocalJson<unknown>(STORAGE_KEYS.usage, null);
          const knownUsed = Math.max(
            prev ? normalizeUsageSummary(prev, "guest").quota.used : 0,
            cached ? normalizeUsageSummary(cached, "guest").quota.used : 0
          );
          if (knownUsed > normalized.quota.used) {
            const merged = normalizeUsageSummary(
              {
                ...normalized,
                quota: {
                  ...normalized.quota,
                  used: knownUsed,
                  remaining: Math.max(0, normalized.quota.limit - knownUsed),
                },
              },
              "guest"
            );
            platformAdapter.writeLocalJson(STORAGE_KEYS.usage, merged);
            return merged;
          }
        }
        platformAdapter.writeLocalJson(STORAGE_KEYS.usage, normalized);
        return normalized;
      });
    } else {
      // Keep last known localStorage value, or 0 / 5 for a new guest
      setUsage((prev) => {
        if (prev) return normalizeUsageSummary(prev, userId ? "free" : "guest");
        const cached = platformAdapter.readLocalJson<unknown>(STORAGE_KEYS.usage, null);
        return cached
          ? normalizeUsageSummary(cached, userId ? "free" : "guest")
          : createDefaultGuestUsage();
      });
    }
  }, [accessToken, userId]);

  useEffect(() => {
    refreshServerTelemetry();
  }, [refreshServerTelemetry]);

  // Open login modal automatically when guest allowance runs out
  useEffect(() => {
    if (!usage) return;
    if (userId || selectedByokProvider) {
      prevGuestLimitReachedRef.current = false;
      return;
    }
    const reached = usage.plan === "guest" && formatQuotaDisplay(usage).isLimitReached;
    if (prevGuestLimitReachedRef.current === false && reached) {
      setAuthOpen(true);
    }
    prevGuestLimitReachedRef.current = reached;
  }, [usage, userId, selectedByokProvider]);

  // Profile upsert + Supabase cloud hydration + guest-to-account migration on login
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!hydrated || !supabase || !userId) return;
    let cancelled = false;

    pendingConvOpsRef.current = createPendingConversationOps();
    isCloudSyncingRef.current = true;
    setIsCloudSyncing(true);

    (async () => {
      try {
        const profilePromise = (async () => {
          const currentUser =
            authUserRef.current ??
            (await supabase.auth.getUser()).data.user;
          if (!currentUser || cancelled) return null;
          return upsertAndLoadUserProfile(supabase, currentUser);
        })();

        const cloudPromise = fetchCloudWorkspace(supabase);
        const [profileResult, cloudResult] = await Promise.allSettled([
          profilePromise,
          cloudPromise,
        ]);

        if (cancelled) return;

        if (profileResult.status === "fulfilled" && profileResult.value) {
          const profile = profileResult.value;
          setUserDisplayName(profile.displayName);
          setUserAvatarUrl(profile.avatarUrl);
          setUserEmail(profile.email);
          if (profile.preferences) {
            setPreferences((prev) => ({ ...prev, ...profile.preferences }));
          }
        }

        const cloud = cloudResult.status === "fulfilled" ? cloudResult.value : null;
        if (!cloud) return;

        const previousSyncedUserId = platformAdapter.readLocalJson<string | null>(
          STORAGE_KEYS.syncedUserId,
          null
        );
        const isGuestMigration = previousSyncedUserId === null;

        const merged = mergeCloudAndGuestWorkspace({
          cloudFolders: cloud.folders,
          cloudConversations: cloud.conversations,
          cloudMemories: cloud.memories,
          guestFolders: foldersRef.current,
          guestConversations: conversationsRef.current,
          guestMemories: memoriesRef.current,
          isGuestMigration,
          generateUuid: createClientId,
        });

        if (
          merged.foldersToUpload.length > 0 ||
          merged.conversationsToUpload.length > 0 ||
          merged.memoriesToUpload.length > 0
        ) {
          await uploadWorkspaceItemsToSupabase(supabase, userId, {
            folders: merged.foldersToUpload,
            conversations: merged.conversationsToUpload,
            memories: merged.memoriesToUpload,
          });
        }

        if (cancelled) return;
        const reconciledConversations = reconcileCloudConversations(
          merged.mergedConversations,
          pendingConvOpsRef.current
        );

        setFolders(merged.mergedFolders);
        setMemories(merged.mergedMemories);
        if (!areConversationsEqual(conversationsRef.current, reconciledConversations)) {
          platformAdapter.writeLocalJson(STORAGE_KEYS.conversations, reconciledConversations);
          setConversations(reconciledConversations);
        }

        if (
          activeConversationIdRef.current &&
          !reconciledConversations.some((c) => c.id === activeConversationIdRef.current)
        ) {
          setActiveConversationId(reconciledConversations[0]?.id ?? null);
        }

        platformAdapter.writeLocalJson(STORAGE_KEYS.syncedUserId, userId);

        if (isGuestMigration && merged.conversationsToUpload.length > 0) {
          notify(
            "success",
            `Moved ${merged.conversationsToUpload.length} guest ${
              merged.conversationsToUpload.length === 1 ? "chat" : "chats"
            } to your account.`
          );
        }
      } catch {
        // Keep local/cached state resilient if Supabase tables are unreachable
      } finally {
        if (!cancelled) {
          isCloudSyncingRef.current = false;
          setIsCloudSyncing(false);
          setHasInitialLoadFinished(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      isCloudSyncingRef.current = false;
    };
  }, [hydrated, userId, notify]);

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
    setTemporaryChat(false);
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
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        setCanvasOpen((v) => !v);
      } else if (e.altKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        setTemporaryChat((v) => !v);
        setTempMessages([]);
        setTempActiveBranch({});
      } else if (mod && e.key === ",") {
        e.preventDefault();
        setSettingsTab("general");
        setSettingsOpen((v) => !v);
      } else if (mod && e.key === "/") {
        e.preventDefault();
        setSettingsTab("shortcuts");
        setSettingsOpen(true);
      } else if (
        e.key === "Escape" &&
        sidebarOpen &&
        !searchOpen &&
        !authOpen &&
        !shareOpen &&
        !settingsOpen &&
        typeof window !== "undefined" &&
        window.innerWidth < 1024
      ) {
        setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNewChat, sidebarOpen, searchOpen, authOpen, shareOpen, settingsOpen]);

  const syncConversationToSupabase = useCallback(
    async (conv: Conversation, newMessages: ChatMessage[]) => {
      const supabase = getSupabaseBrowserClient();
      if (!supabase || !userId || temporaryChat) return;

      await supabase.from("conversations").upsert(
        {
          id: conv.id,
          user_id: userId,
          folder_id: conv.folderId,
          title: conv.title,
          model_id: conv.modelId,
          is_pinned: conv.isPinned,
          is_archived: conv.isArchived,
          last_message_at: conv.lastMessageAt,
          created_at: conv.createdAt,
        },
        { onConflict: "id" }
      );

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
          })),
          { onConflict: "id" }
        );
      }

      if (conv.canvas) {
        await supabase.from("canvas_documents").upsert(
          {
            id: conv.canvas.id,
            conversation_id: conv.id,
            user_id: userId,
            title: conv.canvas.title,
            doc_type: conv.canvas.docType,
            language: conv.canvas.language,
            content: conv.canvas.content,
            version: conv.canvas.version,
            versions: conv.canvas.versions,
            updated_at: conv.canvas.updatedAt,
          },
          { onConflict: "id" }
        );
      }
    },
    [userId, temporaryChat]
  );

  const isGuestBlockedByQuota = useCallback(() => {
    return Boolean(
      !userId &&
        !selectedByokProvider &&
        usage?.plan === "guest" &&
        formatQuotaDisplay(usage).isLimitReached
    );
  }, [userId, selectedByokProvider, usage]);

  const sendPromptTurn = useCallback(
    async (opts: {
      text: string;
      parentId: string | null;
      existingConvId: string | null;
      turnAttachments?: LocalAttachment[];
      forceWebSearch?: boolean;
      overrideModelId?: string;
      regenerateFromUserMsgId?: string;
    }) => {
      if (isGuestBlockedByQuota()) {
        setAuthOpen(true);
        return;
      }

      if (isStreaming) {
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setIsStreaming(false);
        setStreamingMessageId(null);
      }

      const isRegenerate = Boolean(opts.regenerateFromUserMsgId);
      const trimmed = opts.text.trim();
      if (!isRegenerate && !trimmed && (!opts.turnAttachments || opts.turnAttachments.length === 0)) {
        return;
      }

      const now = new Date().toISOString();
      const convId = temporaryChat
        ? "temp"
        : opts.existingConvId || createClientId();

      const userMsgId = opts.regenerateFromUserMsgId || createClientId();
      const assistantMsgId = createClientId();

      const userMessage: ChatMessage | null = isRegenerate
        ? null
        : {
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

      // Memory auto-extraction for non-temporary new prompts
      if (!isRegenerate && !temporaryChat && preferences.memoryEnabled) {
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
      let resolvedConvForSync: Conversation | null = null;

      if (temporaryChat) {
        if (isRegenerate) {
          historyForRequest = buildAncestorChain(tempMessages, userMsgId);
          setTempMessages((prev) => [...prev, assistantPlaceholder]);
          setTempActiveBranch((prev) => ({
            ...prev,
            [userMsgId]: assistantMsgId,
          }));
        } else {
          const ancestors = buildAncestorChain(tempMessages, opts.parentId);
          historyForRequest = [...ancestors, userMessage!];
          setTempMessages((prev) => [...prev, userMessage!, assistantPlaceholder]);
          setTempActiveBranch((prev) => ({
            ...prev,
            [opts.parentId ?? "__root__"]: userMsgId,
            [userMsgId]: assistantMsgId,
          }));
        }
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
          if (isCloudSyncingRef.current) {
            pendingConvOpsRef.current.deletedIds.delete(convId);
            pendingConvOpsRef.current.upserted.set(convId, targetConv);
          }
          updateConversations((prev) => [targetConv!, ...prev]);
          setActiveConversationId(convId);
        }

        if (targetConv.folderId) {
          folderPrompt = folders.find((f) => f.id === targetConv!.folderId)?.systemPrompt || "";
        }

        if (isRegenerate) {
          historyForRequest = buildAncestorChain(targetConv.messages, userMsgId);
          resolvedConvForSync = {
            ...targetConv,
            lastMessageAt: now,
            activeBranchByParent: {
              ...targetConv.activeBranchByParent,
              [userMsgId]: assistantMsgId,
            },
          };
          updateConversations((prev) =>
            prev.map((c) => {
              if (c.id !== convId) return c;
              const updated = {
                ...c,
                lastMessageAt: now,
                activeBranchByParent: {
                  ...c.activeBranchByParent,
                  [userMsgId]: assistantMsgId,
                },
                messages: [...c.messages, assistantPlaceholder],
              };
              if (isCloudSyncingRef.current) {
                pendingConvOpsRef.current.upserted.set(convId, updated);
              }
              return updated;
            })
          );
        } else {
          const ancestors = buildAncestorChain(targetConv.messages, opts.parentId);
          historyForRequest = [...ancestors, userMessage!];
          resolvedConvForSync = {
            ...targetConv,
            lastMessageAt: now,
            activeBranchByParent: {
              ...targetConv.activeBranchByParent,
              [opts.parentId ?? "__root__"]: userMsgId,
              [userMsgId]: assistantMsgId,
            },
          };
          updateConversations((prev) =>
            prev.map((c) => {
              if (c.id !== convId) return c;
              const updated = {
                ...c,
                lastMessageAt: now,
                activeBranchByParent: {
                  ...c.activeBranchByParent,
                  [opts.parentId ?? "__root__"]: userMsgId,
                  [userMsgId]: assistantMsgId,
                },
                messages: [...c.messages, userMessage!, assistantPlaceholder],
              };
              if (isCloudSyncingRef.current) {
                pendingConvOpsRef.current.upserted.set(convId, updated);
              }
              return updated;
            })
          );
        }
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
          modelId: opts.overrideModelId ?? selectedModelId,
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
            setUsage((prev) => {
              const base = prev
                ? normalizeUsageSummary(prev, userId ? "free" : "guest")
                : createDefaultGuestUsage();
              const next = normalizeUsageSummary(
                {
                  ...base,
                  quota: {
                    ...base.quota,
                    ...quota,
                  },
                },
                userId ? "free" : "guest"
              );
              platformAdapter.writeLocalJson(STORAGE_KEYS.usage, next);
              return next;
            });
          },
          onCompleted: (meta) => {
            void refreshServerTelemetry();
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
            if (!userId && (err.code === "QUOTA_EXCEEDED" || err.code === "GUEST_DAILY_LIMIT_REACHED")) {
              setUsage((prev) => {
                const base = prev ? normalizeUsageSummary(prev, "guest") : createDefaultGuestUsage();
                const limit = base.quota.limit || 5;
                const next = normalizeUsageSummary(
                  { ...base, quota: { ...base.quota, used: limit, remaining: 0, reserved: 0 } },
                  "guest"
                );
                platformAdapter.writeLocalJson(STORAGE_KEYS.usage, next);
                return next;
              });
              setAuthOpen(true);
            }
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

      if (!temporaryChat && resolvedConvForSync) {
        const finalAssistant: ChatMessage = {
          ...assistantPlaceholder,
          content: accumulatedText,
          sources: resolvedSources,
          searchError: resolvedSearchError,
          providerUsed: resolvedProvider || undefined,
          modelUsed: resolvedModel || undefined,
          isEstimated: resolvedEstimated,
        };
        const toSync = userMessage ? [userMessage, finalAssistant] : [finalAssistant];
        syncConversationToSupabase(resolvedConvForSync, toSync);
      }

      refreshServerTelemetry();
    },
    [
      isGuestBlockedByQuota,
      isStreaming,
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
    if (isGuestBlockedByQuota()) {
      setAuthOpen(true);
      return;
    }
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
      turnAttachments: targetMsg.attachments,
    });
  };

  const handleRegenerate = (assistantMessageId: string, overrideModelId?: string) => {
    const idx = activeBranchView.path.findIndex((m) => m.id === assistantMessageId);
    if (idx <= 0) return;
    const parentUserMsg = activeBranchView.path[idx - 1];
    if (!parentUserMsg || parentUserMsg.role !== "user") return;
    if (overrideModelId) {
      setSelectedModelId(overrideModelId);
      setSelectedByokProvider(null);
    }
    sendPromptTurn({
      text: parentUserMsg.content,
      parentId: parentUserMsg.id,
      existingConvId: activeConversationId,
      turnAttachments: parentUserMsg.attachments,
      overrideModelId,
      regenerateFromUserMsgId: parentUserMsg.id,
    });
  };

  const handleBranchInNewChat = (assistantMessageId: string) => {
    if (!activeConversation) return;
    const branched = branchConversationAtMessage(
      activeConversation,
      assistantMessageId,
      createClientId
    );
    if (isCloudSyncingRef.current) {
      pendingConvOpsRef.current.upserted.set(branched.id, branched);
    }
    updateConversations((prev) => [branched, ...prev]);
    setActiveConversationId(branched.id);
    syncConversationToSupabase(branched, branched.messages);
    notify("success", "Branched into a new conversation.");
  };

  const handleDuplicateConversation = (convId: string) => {
    const target = conversations.find((c) => c.id === convId);
    if (!target) return;
    const copy = duplicateConversation(target, createClientId);
    if (isCloudSyncingRef.current) {
      pendingConvOpsRef.current.upserted.set(copy.id, copy);
    }
    updateConversations((prev) => [copy, ...prev]);
    setActiveConversationId(copy.id);
    syncConversationToSupabase(copy, copy.messages);
    notify("success", "Duplicated conversation.");
  };

  const handleReact = (messageId: string, reaction: "like" | "dislike") => {
    const targetMsg = activeBranchView.path.find((m) => m.id === messageId);
    const nextReaction = targetMsg?.reaction === reaction ? null : reaction;
    const updateMsg = (list: ChatMessage[]) =>
      list.map((m) => (m.id === messageId ? { ...m, reaction: nextReaction } : m));

    if (temporaryChat) {
      setTempMessages(updateMsg);
      return;
    }
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversationId ? { ...c, messages: updateMsg(c.messages) } : c
      )
    );
    const sb = getSupabaseBrowserClient();
    if (sb && userId) {
      sb.from("messages")
        .update({ reaction: nextReaction })
        .eq("id", messageId)
        .eq("user_id", userId);
    }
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
      const sb = getSupabaseBrowserClient();
      if (sb && userId) {
        sb.from("canvas_documents").upsert(
          {
            id: doc.id,
            conversation_id: activeConversationId,
            user_id: userId,
            title: doc.title,
            doc_type: doc.docType,
            language: doc.language,
            content: doc.content,
            version: doc.version,
            versions: doc.versions,
            updated_at: doc.updatedAt,
          },
          { onConflict: "id" }
        );
      }
    }
    if (typeof window !== "undefined" && window.innerWidth < 1280) {
      setSidebarOpen(false);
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
      const sb = getSupabaseBrowserClient();
      if (sb && userId) {
        sb.from("canvas_documents").upsert(
          {
            id: next.id,
            conversation_id: activeConversationId,
            user_id: userId,
            title: next.title,
            doc_type: next.docType,
            language: next.language,
            content: next.content,
            version: next.version,
            versions: next.versions,
            updated_at: next.updatedAt,
          },
          { onConflict: "id" }
        );
      }
    }
  };

  const handleToggleCanvas = () => {
    if (!canvasOpen) {
      if (typeof window !== "undefined" && window.innerWidth < 1280) {
        setSidebarOpen(false);
      }
      if (!activeCanvasDoc) {
        handleOpenInCanvas({
          title: "Untitled document",
          docType: "markdown",
          language: "markdown",
          content: "",
        });
        return;
      }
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

  const sidebarHistoryViewState = useMemo(() => {
    const visibleCount = conversations
      .filter((c) => !c.isArchived)
      .filter((c) => (activeFolderFilter ? c.folderId === activeFolderFilter : true))
      .length;
    return computeSidebarHistoryViewState({
      hydrated,
      hasInitialLoadFinished,
      isCloudSyncing,
      totalCount: conversations.length,
      visibleCount,
    });
  }, [conversations, activeFolderFilter, hydrated, hasInitialLoadFinished, isCloudSyncing]);

  if (!authChecked) {
    return (
      <div className="flex h-screen w-full overflow-hidden bg-[var(--background)]" aria-busy="true" aria-label="Loading Adlix">
        <div className="hidden w-64 shrink-0 flex-col gap-3 border-r border-[var(--border)] p-4 md:flex">
          <div className="h-8 w-28 animate-pulse rounded-lg bg-[var(--surface-elevated)]" />
          <div className="mt-4 h-9 w-full animate-pulse rounded-xl bg-[var(--surface-elevated)]" />
          <div className="h-9 w-full animate-pulse rounded-xl bg-[var(--surface-elevated)]" />
          <div className="mt-6 space-y-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-8 w-full animate-pulse rounded-lg bg-[var(--surface-elevated)]" style={{ animationDelay: `${i * 120}ms` }} />
            ))}
          </div>
          <div className="mt-auto flex items-center gap-2.5">
            <div className="h-8 w-8 animate-pulse rounded-full bg-[var(--surface-elevated)]" />
            <div className="flex-1 space-y-1.5">
              <div className="h-3 w-24 animate-pulse rounded bg-[var(--surface-elevated)]" />
              <div className="h-3 w-16 animate-pulse rounded bg-[var(--surface-elevated)]" />
            </div>
          </div>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6">
          <div className="h-12 w-12 animate-pulse rounded-full bg-[var(--surface-elevated)]" />
          <div className="h-8 w-72 max-w-full animate-pulse rounded-lg bg-[var(--surface-elevated)]" />
          <div className="h-28 w-full max-w-2xl animate-pulse rounded-3xl bg-[var(--surface-elevated)]" />
          <div className="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-2xl bg-[var(--surface-elevated)]" style={{ animationDelay: `${i * 120}ms` }} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={280}>
        <div className="flex h-screen w-full overflow-hidden bg-[var(--background)] text-[var(--foreground)]">
      {/* Error Boundary 1: Sidebar */}
      <SectionErrorBoundary sectionName="Sidebar">
        <Sidebar
          open={sidebarOpen}
          widthPx={sidebarWidth}
          onResizeWidth={(nextWidth) => {
            const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
            setSidebarWidth(
              clampSidebarWidth(nextWidth, vw, canvasOpen ? canvasWidth : 0)
            );
          }}
          onCloseMobile={() => {
            if (typeof window !== "undefined" && window.innerWidth < 1024) {
              setSidebarOpen(false);
            }
          }}
          onCollapseDesktop={() => setSidebarOpen(false)}
          conversations={conversations}
          historyViewState={sidebarHistoryViewState}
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
            const sb = getSupabaseBrowserClient();
            if (sb && userId) {
              sb.from("folders").delete().eq("id", folderId).eq("user_id", userId);
            }
          }}
          onTogglePin={(id) => {
            const target = conversations.find((c) => c.id === id);
            const nextPinned = !(target?.isPinned ?? false);
            updateConversations((prev) =>
              prev.map((c) => (c.id === id ? { ...c, isPinned: nextPinned } : c))
            );
            const sb = getSupabaseBrowserClient();
            if (sb && userId) {
              sb.from("conversations")
                .update({ is_pinned: nextPinned })
                .eq("id", id)
                .eq("user_id", userId);
            }
          }}
          onArchiveConversation={(id) => {
            updateConversations((prev) =>
              prev.map((c) => (c.id === id ? { ...c, isArchived: true } : c))
            );
            if (activeConversationId === id) setActiveConversationId(null);
            const sb = getSupabaseBrowserClient();
            if (sb && userId) {
              sb.from("conversations")
                .update({ is_archived: true })
                .eq("id", id)
                .eq("user_id", userId);
            }
            notify("info", "Chat archived.");
          }}
          onDeleteConversation={(id) => {
            if (isCloudSyncingRef.current) {
              pendingConvOpsRef.current.deletedIds.add(id);
              pendingConvOpsRef.current.upserted.delete(id);
            }
            updateConversations((prev) => prev.filter((c) => c.id !== id));
            if (activeConversationId === id) setActiveConversationId(null);
            const sb = getSupabaseBrowserClient();
            if (sb && userId) {
              sb.from("conversations").delete().eq("id", id).eq("user_id", userId);
            }
          }}
          onRenameConversation={(id, title) => {
            if (isCloudSyncingRef.current) {
              pendingConvOpsRef.current.renamedTitles.set(id, title);
            }
            updateConversations((prev) =>
              prev.map((c) => (c.id === id ? { ...c, title } : c))
            );
            const sb = getSupabaseBrowserClient();
            if (sb && userId) {
              sb.from("conversations")
                .update({ title })
                .eq("id", id)
                .eq("user_id", userId);
            }
          }}
          onDuplicateConversation={handleDuplicateConversation}
          onMoveToFolder={(id, folderId) => {
            updateConversations((prev) =>
              prev.map((c) => (c.id === id ? { ...c, folderId } : c))
            );
            const sb = getSupabaseBrowserClient();
            if (sb && userId) {
              sb.from("conversations")
                .update({ folder_id: folderId })
                .eq("id", id)
                .eq("user_id", userId);
            }
          }}
          onExportMarkdown={handleExportMarkdown}
          onExportPdf={handleExportPdf}
          onShareConversation={(id) => {
            setShareTargetId(id);
            setShareOpen(true);
          }}
          usage={usage}
          userEmail={userEmail}
          userDisplayName={userDisplayName}
          userAvatarUrl={userAvatarUrl}
          onOpenAuth={() => setAuthOpen(true)}
          onOpenSettings={(tab) => {
            if (tab) setSettingsTab(tab);
            setSettingsOpen(true);
          }}
          onSignOut={async () => {
            const sb = getSupabaseBrowserClient();
            if (sb) await sb.auth.signOut();
            try {
              const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "";
              await fetch(`${apiBase}/api/v1/auth/logout`, {
                method: "POST",
                credentials: "include",
              });
            } catch {}
            authUserRef.current = null;
            isCloudSyncingRef.current = false;
            pendingConvOpsRef.current = createPendingConversationOps();
            setIsCloudSyncing(false);
            setHasInitialLoadFinished(true);
            platformAdapter.removeLocalKey(STORAGE_KEYS.syncedUserId);
            platformAdapter.removeLocalKey(STORAGE_KEYS.conversations);
            platformAdapter.removeLocalKey(STORAGE_KEYS.folders);
            platformAdapter.removeLocalKey(STORAGE_KEYS.memories);
            platformAdapter.removeLocalKey(STORAGE_KEYS.usage);
            setUsage(createDefaultGuestUsage());
            setAccessToken(undefined);
            setUserEmail(null);
            setUserId(null);
            setUserDisplayName(null);
            setUserAvatarUrl(null);
            setConversations([]);
            setFolders([]);
            setMemories([]);
            setActiveConversationId(null);
            setActiveFolderFilter(null);
            setTempMessages([]);
            setTempActiveBranch({});
            setTempCanvas(null);
            setCanvasOpen(false);
            setSettingsOpen(false);
            setShareOpen(false);
            setSelectedModelId("auto");
            prevGuestLimitReachedRef.current = null;
            notify("info", "Logged out. Returned to Guest mode.");
          }}
        />
      </SectionErrorBoundary>

      {/* Main Column */}
      <div
        className={`flex min-w-0 flex-1 flex-col transition-colors duration-200 ${
          temporaryChat ? "bg-[var(--temp-bg)]" : "bg-[var(--background)]"
        }`}
      >
        {/* Error Boundary 2: Top Bar */}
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
              setTempActiveBranch({});
            }}
            canShare={Boolean(activeConversation && activeConversation.messages.length > 0 && !temporaryChat)}
            onOpenShare={() => {
              setShareTargetId(activeConversationId);
              setShareOpen(true);
            }}
            canvasOpen={canvasOpen}
            onToggleCanvas={handleToggleCanvas}
            onOpenAuth={() => setAuthOpen(true)}
          />
        </SectionErrorBoundary>

        {/* Split Workspace: Chat + Canvas */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {(() => {
              const isEmpty = activeBranchView.path.length === 0;
              const guestLimitBanner =
                usage?.plan === "guest" &&
                formatQuotaDisplay(usage).isLimitReached &&
                !selectedByokProvider ? (
                  <div
                    role="status"
                    className={`no-print mx-auto flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs ${
                      isEmpty ? "max-w-2xl" : "mb-2 max-w-3xl"
                    }`}
                  >
                    <div className="text-[var(--foreground)]">
                      <span className="font-semibold text-amber-500">Guest limit reached</span>{" "}
                      <span className="text-[var(--muted-foreground)]">
                        ({formatQuotaDisplay(usage).shortCounterText}). Log in free or add your own API key (BYOK) to continue.
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAuthOpen(true)}
                        className="rounded-lg bg-[#10a37f] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0e906f] transition-colors"
                      >
                        Log in
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSettingsTab("providers");
                          setSettingsOpen(true);
                        }}
                        className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                      >
                        Add API key (BYOK)
                      </button>
                    </div>
                  </div>
                ) : null;

              const composerNode = (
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
                    temporaryChat={temporaryChat}
                    onToggleTemporaryChat={() => {
                      setTemporaryChat((v) => !v);
                      setTempMessages([]);
                      setTempActiveBranch({});
                    }}
                    onNewChat={handleNewChat}
                    embedded={isEmpty}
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
              );

              return (
                <>
                  {/* Error Boundary 3: Chat Stream */}
                  <SectionErrorBoundary sectionName="Chat Viewport">
                    <ChatViewport
                      messages={activeBranchView.path}
                      siblingsByMessageId={activeBranchView.siblingsByMessageId}
                      isStreaming={isStreaming}
                      streamingMessageId={streamingMessageId}
                      temporaryChat={temporaryChat}
                      isSignedIn={Boolean(userId)}
                      models={models}
                      composerSlot={isEmpty ? composerNode : undefined}
                      bannerSlot={isEmpty ? guestLimitBanner : undefined}
                      onSelectBranch={handleSelectBranch}
                      onEditMessage={handleEditMessage}
                      onRegenerate={handleRegenerate}
                      onReact={handleReact}
                      onBranchInNewChat={handleBranchInNewChat}
                      onClearTemporaryChat={() => {
                        setTempMessages([]);
                        setTempActiveBranch({});
                      }}
                      onExitTemporaryChat={() => {
                        setTemporaryChat(false);
                        setTempMessages([]);
                        setTempActiveBranch({});
                      }}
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

                  {!isEmpty && guestLimitBanner}
                  {!isEmpty && composerNode}
                </>
              );
            })()}
          </main>

          <AnimatePresence initial={false}>
            {canvasOpen && activeCanvasDoc && (
              <SectionErrorBoundary sectionName="Canvas Editor">
                <CanvasPanel
                  doc={activeCanvasDoc}
                  widthPx={canvasWidth}
                  onResizeWidth={(nextWidth) => {
                    const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
                    const reservedSidebar =
                      sidebarOpen && vw >= 1024 ? sidebarWidth : 0;
                    setCanvasWidth(clampCanvasWidth(nextWidth, vw, reservedSidebar));
                  }}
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
          </AnimatePresence>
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
        initialError={authInitialError}
        onClose={() => {
          setAuthOpen(false);
          setAuthInitialError("");
          if (typeof window !== "undefined") {
            window.history.replaceState({}, "", window.location.pathname);
          }
        }}
        onSuccess={() => {
          if (typeof window !== "undefined") {
            window.history.replaceState({}, "", window.location.pathname);
          }
          notify("success", "Logged in successfully.");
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
        onUpdatePreferences={(nextPrefs) => {
          setPreferences(nextPrefs);
          const sb = getSupabaseBrowserClient();
          if (sb && userId) {
            sb.from("profiles")
              .update({
                theme: nextPrefs.theme,
                default_model: nextPrefs.defaultModel,
                custom_instructions: nextPrefs.customInstructions,
                memory_enabled: nextPrefs.memoryEnabled,
              })
              .eq("id", userId);
          }
        }}
        memories={memories}
        onAddMemory={(content) => {
          const item: MemoryItem = {
            id: createClientId(),
            content,
            createdAt: new Date().toISOString(),
          };
          setMemories((prev) => [item, ...prev]);
          const sb = getSupabaseBrowserClient();
          if (sb && userId) {
            sb.from("memories").insert({
              id: item.id,
              user_id: userId,
              content: item.content,
            });
          }
        }}
        onDeleteMemory={(id) => {
          setMemories((prev) => prev.filter((m) => m.id !== id));
          const sb = getSupabaseBrowserClient();
          if (sb && userId) {
            sb.from("memories").delete().eq("id", id).eq("user_id", userId);
          }
        }}
        archivedConversations={conversations.filter((c) => c.isArchived)}
        onUnarchiveConversation={(id) => {
          updateConversations((prev) =>
            prev.map((c) => (c.id === id ? { ...c, isArchived: false } : c))
          );
          const sb = getSupabaseBrowserClient();
          if (sb && userId) {
            sb.from("conversations")
              .update({ is_archived: false })
              .eq("id", id)
              .eq("user_id", userId);
          }
        }}
        onDeleteConversation={(id) => {
          if (isCloudSyncingRef.current) {
            pendingConvOpsRef.current.deletedIds.add(id);
            pendingConvOpsRef.current.upserted.delete(id);
          }
          updateConversations((prev) => prev.filter((c) => c.id !== id));
          const sb = getSupabaseBrowserClient();
          if (sb && userId) {
            sb.from("conversations").delete().eq("id", id).eq("user_id", userId);
          }
        }}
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
            updateConversations(() => check.bundle!.conversations);
            if (check.bundle.folders) setFolders(check.bundle.folders);
            if (check.bundle.memories) setMemories(check.bundle.memories);
            if (check.bundle.preferences) setPreferences(check.bundle.preferences);
            notify("success", "Imported conversations and settings.");
          } catch {
            notify("error", "Could not parse JSON export file.");
          }
        }}
        onDeleteAllChats={() => {
          if (isCloudSyncingRef.current) {
            for (const c of conversationsRef.current) {
              pendingConvOpsRef.current.deletedIds.add(c.id);
            }
            pendingConvOpsRef.current.upserted.clear();
          }
          updateConversations(() => []);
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
        onOpenAuth={() => setAuthOpen(true)}
        onSignOut={async () => {
          const sb = getSupabaseBrowserClient();
          if (sb) await sb.auth.signOut();
          try {
            const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "";
            await fetch(`${apiBase}/api/v1/auth/logout`, {
              method: "POST",
              credentials: "include",
            });
          } catch {}
          authUserRef.current = null;
          isCloudSyncingRef.current = false;
          pendingConvOpsRef.current = createPendingConversationOps();
          setIsCloudSyncing(false);
          setHasInitialLoadFinished(true);
          platformAdapter.removeLocalKey(STORAGE_KEYS.syncedUserId);
          platformAdapter.removeLocalKey(STORAGE_KEYS.conversations);
          platformAdapter.removeLocalKey(STORAGE_KEYS.folders);
          platformAdapter.removeLocalKey(STORAGE_KEYS.memories);
          platformAdapter.removeLocalKey(STORAGE_KEYS.usage);
          setUsage(createDefaultGuestUsage());
          setAccessToken(undefined);
          setUserEmail(null);
          setUserId(null);
          setUserDisplayName(null);
          setUserAvatarUrl(null);
          setConversations([]);
          setFolders([]);
          setMemories([]);
          setActiveConversationId(null);
          setActiveFolderFilter(null);
          setTempMessages([]);
          setTempActiveBranch({});
          setTempCanvas(null);
          setCanvasOpen(false);
          setSettingsOpen(false);
          setShareOpen(false);
          setSelectedModelId("auto");
          prevGuestLimitReachedRef.current = null;
          notify("info", "Logged out. Returned to Guest mode.");
        }}
      />

          <ToastContainer
            toasts={toasts}
            onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
          />
        </div>
      </TooltipProvider>
    </MotionConfig>
  );
}
