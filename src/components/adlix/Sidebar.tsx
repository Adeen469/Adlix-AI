"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ChevronRight,
  CopyPlus,
  Download,
  FileText,
  Folder,
  FolderPlus,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Search,
  Settings,
  Share,
  SquarePen,
  Trash2,
  KeyRound,
  LogIn,
  LogOut,
  Gauge,
  ChevronsUpDown,
  User as UserIcon,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { Conversation, FolderProject } from "@/lib/store/types";
import {
  formatQuotaDisplay,
  normalizeUsageSummary,
  SIDEBAR_WIDTH_BOUNDS,
  type SidebarHistoryViewState,
} from "@/lib/store/chatStore";
import { SectionErrorBoundary } from "@/components/ui/ErrorBoundary";
import type { UsageSummary } from "@/shared/contracts";
import { cn, getDateBucket, type DateBucket } from "@/lib/utils";
import { AdlixMark } from "./AdlixLogo";

export { AdlixMark };

interface SidebarProps {
  open: boolean;
  widthPx?: number;
  onResizeWidth?: (nextWidth: number) => void;
  onCloseMobile: () => void;
  onCollapseDesktop: () => void;
  conversations: Conversation[];
  historyViewState?: SidebarHistoryViewState;
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onOpenSearch: () => void;
  folders: FolderProject[];
  activeFolderFilter: string | null;
  onSelectFolderFilter: (folderId: string | null) => void;
  onCreateFolder: (name: string, systemPrompt: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onTogglePin: (id: string) => void;
  onArchiveConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => void;
  onDuplicateConversation: (id: string) => void;
  onMoveToFolder: (id: string, folderId: string | null) => void;
  onExportMarkdown: (id: string) => void;
  onExportPdf: (id: string) => void;
  onShareConversation: (id: string) => void;
  usage: UsageSummary | null;
  userEmail: string | null;
  userDisplayName?: string | null;
  userAvatarUrl?: string | null;
  onOpenAuth: () => void;
  onOpenSettings: (tab?: string) => void;
  onSignOut: () => Promise<void> | void;
}

export function Sidebar({
  open,
  widthPx = SIDEBAR_WIDTH_BOUNDS.default,
  onResizeWidth,
  onCloseMobile,
  onCollapseDesktop,
  conversations,
  historyViewState,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onOpenSearch,
  folders,
  activeFolderFilter,
  onSelectFolderFilter,
  onCreateFolder,
  onDeleteFolder,
  onTogglePin,
  onArchiveConversation,
  onDeleteConversation,
  onRenameConversation,
  onDuplicateConversation,
  onMoveToFolder,
  onExportMarkdown,
  onExportPdf,
  onShareConversation,
  usage,
  userEmail,
  userDisplayName,
  userAvatarUrl,
  onOpenAuth,
  onOpenSettings,
  onSignOut,
}: SidebarProps) {
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [menuOpenUpward, setMenuOpenUpward] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [guestAllowanceOpen, setGuestAllowanceOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [avatarOverride, setAvatarOverride] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const guestAllowanceRef = useRef<HTMLDivElement | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderPrompt, setNewFolderPrompt] = useState("");
  const [isDraggingWidth, setIsDraggingWidth] = useState(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const touchStartXRef = useRef<number | null>(null);


  const handleAvatarFile = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      window.alert("Photo 5 MB se badi hai. Choti photo choose karo.");
      return;
    }
    setAvatarBusy(true);
    try {
      const bitmap = await createImageBitmap(file);
      const size = 512;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas");
      const side = Math.min(bitmap.width, bitmap.height);
      ctx.drawImage(
        bitmap,
        (bitmap.width - side) / 2,
        (bitmap.height - side) / 2,
        side,
        side,
        0,
        0,
        size,
        size,
      );
      const image = canvas.toDataURL("image/jpeg", 0.85);
      const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "";
      const res = await fetch(`${apiBase}/api/v1/auth/avatar`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setAvatarOverride(data.avatar || image);
      setAvatarLoadError(false);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "Photo upload nahi hui.");
    } finally {
      setAvatarBusy(false);
    }
  };

  useEffect(() => {
    setAvatarLoadError(false);
  }, [userAvatarUrl]);

  useEffect(() => {
    if (!guestAllowanceOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (guestAllowanceRef.current && !guestAllowanceRef.current.contains(e.target as Node)) {
        setGuestAllowanceOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setGuestAllowanceOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [guestAllowanceOpen]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProfileMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [profileMenuOpen]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (!menuOpenId) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setMenuOpenId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpenId(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpenId]);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onResizeWidth) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = widthPx;
    setIsDraggingWidth(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const onPointerMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      onResizeWidth(startWidth + delta);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      setIsDraggingWidth(false);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  };

  const visibleChats = useMemo(() => {
    return conversations
      .filter((c) => !c.isArchived)
      .filter((c) => (activeFolderFilter ? c.folderId === activeFolderFilter : true))
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  }, [conversations, activeFolderFilter]);

  const pinnedChats = useMemo(
    () => visibleChats.filter((c) => c.isPinned),
    [visibleChats]
  );

  const groupedChats = useMemo(() => {
    const buckets: Record<DateBucket, Conversation[]> = {
      Today: [],
      Yesterday: [],
      "Previous 7 Days": [],
      "Previous 30 Days": [],
      Older: [],
    };
    for (const c of visibleChats) {
      if (c.isPinned) continue;
      buckets[getDateBucket(c.lastMessageAt)].push(c);
    }
    return buckets;
  }, [visibleChats]);

  const handleFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    onCreateFolder(newFolderName.trim(), newFolderPrompt.trim());
    setNewFolderName("");
    setNewFolderPrompt("");
    setShowNewFolderForm(false);
  };

  const renderChatRow = (conv: Conversation) => {
    const isActive = conv.id === activeConversationId;
    const isMenuOpen = menuOpenId === conv.id;

    const commitRename = () => {
      const nextTitle = renameDraft.trim();
      if (nextTitle && nextTitle !== conv.title) {
        onRenameConversation(conv.id, nextTitle);
      }
      setRenamingId(null);
    };

    if (renamingId === conv.id) {
      return (
        <form
          key={conv.id}
          onSubmit={(e) => {
            e.preventDefault();
            commitRename();
          }}
          className="px-2 py-1"
        >
          <input
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setRenamingId(null);
              }
            }}
            aria-label={`Rename conversation ${conv.title}`}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)] outline-none focus:border-[#10a37f]"
          />
        </form>
      );
    }

    return (
      <div
        key={conv.id}
        className={cn(
          "group relative flex items-center rounded-lg transition-colors",
          isActive
            ? "bg-[var(--surface-elevated)] font-medium text-[var(--foreground)]"
            : "text-[var(--foreground)]/85 hover:bg-[var(--surface-hover)]"
        )}
      >
        <button
          type="button"
          onClick={() => {
            onSelectConversation(conv.id);
            onCloseMobile();
          }}
          onDoubleClick={() => {
            setRenamingId(conv.id);
            setRenameDraft(conv.title);
          }}
          title={conv.title}
          className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-[13px]"
        >
          {conv.isPinned && <Pin className="h-3 w-3 shrink-0 text-[#10a37f]" />}
          <span className="truncate">{conv.title}</span>
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!isMenuOpen && typeof window !== "undefined") {
              const rect = e.currentTarget.getBoundingClientRect();
              setMenuOpenUpward(rect.bottom > window.innerHeight - 280);
            }
            setMenuOpenId(isMenuOpen ? null : conv.id);
          }}
          aria-label={`Options for '${conv.title}'`}
          className={cn(
            "mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-opacity",
            isMenuOpen || isActive ? "opacity-100" : "opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
          )}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        <AnimatePresence>
          {isMenuOpen && (
            <motion.div
              ref={menuContainerRef}
              initial={{ opacity: 0, scale: 0.96, y: menuOpenUpward ? 4 : -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: menuOpenUpward ? 4 : -4 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              className={cn(
                "absolute right-1 z-50 w-48 rounded-xl border border-[var(--border)] bg-[var(--background)] p-1 shadow-xl",
                menuOpenUpward ? "bottom-full mb-1 origin-bottom-right" : "top-full mt-1 origin-top-right"
              )}
            >
            <button
              type="button"
              onClick={() => {
                onTogglePin(conv.id);
                setMenuOpenId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
            >
              {conv.isPinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
              {conv.isPinned ? "Unpin" : "Pin chat"}
            </button>
            <button
              type="button"
              onClick={() => {
                setRenamingId(conv.id);
                setRenameDraft(conv.title);
                setMenuOpenId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
            >
              <Pencil className="h-3.5 w-3.5" />
              Rename
            </button>
            <button
              type="button"
              onClick={() => {
                onDuplicateConversation(conv.id);
                setMenuOpenId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
            >
              <CopyPlus className="h-3.5 w-3.5" />
              Duplicate
            </button>
            <button
              type="button"
              onClick={() => {
                onShareConversation(conv.id);
                setMenuOpenId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
            >
              <Share className="h-3.5 w-3.5" />
              Share link
            </button>
            <button
              type="button"
              onClick={() => {
                onExportMarkdown(conv.id);
                setMenuOpenId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
            >
              <Download className="h-3.5 w-3.5" />
              Export Markdown
            </button>
            <button
              type="button"
              onClick={() => {
                onExportPdf(conv.id);
                setMenuOpenId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
            >
              <FileText className="h-3.5 w-3.5" />
              Export PDF
            </button>
            {folders.length > 0 && (
              <div className="my-1 border-t border-[var(--border)] pt-1">
                <div className="px-2.5 py-1 text-[10px] font-medium text-[var(--muted-foreground)]">
                  Move to project
                </div>
                {conv.folderId && (
                  <button
                    type="button"
                    onClick={() => {
                      onMoveToFolder(conv.id, null);
                      setMenuOpenId(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1 text-xs hover:bg-[var(--surface-hover)]"
                  >
                    Remove from project
                  </button>
                )}
                {folders.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      onMoveToFolder(conv.id, f.id);
                      setMenuOpenId(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1 text-xs hover:bg-[var(--surface-hover)]"
                  >
                    <Folder className="h-3 w-3 shrink-0" style={{ color: f.color }} />
                    <span className="truncate">{f.name}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="my-1 border-t border-[var(--border)]" />
            <button
              type="button"
              onClick={() => {
                onArchiveConversation(conv.id);
                setMenuOpenId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
            >
              <Archive className="h-3.5 w-3.5" />
              Archive
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteConversation(conv.id);
                setMenuOpenId(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-rose-500 hover:bg-rose-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  return (
    <>
      {/* Mobile & Split-Screen Drawer Backdrop */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-30 bg-black/50 lg:hidden"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      <aside
        aria-label="Chat navigation"
        style={{ "--sidebar-width": `${widthPx}px` } as React.CSSProperties}
        onTouchStart={(e) => {
          touchStartXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = touchStartXRef.current;
          const endX = e.changedTouches[0]?.clientX;
          touchStartXRef.current = null;
          if (startX !== null && endX !== undefined && startX - endX > 60) {
            onCloseMobile();
          }
        }}
        className={cn(
          "no-print fixed inset-y-0 left-0 z-40 flex w-[260px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar)] lg:relative",
          !isDraggingWidth && "transition-[width,transform,opacity] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]",
          open
            ? "translate-x-0 shadow-2xl lg:w-[var(--sidebar-width)] lg:opacity-100 lg:shadow-none"
            : "-translate-x-full invisible lg:w-0 lg:overflow-hidden lg:border-r-0 lg:opacity-0 lg:pointer-events-none"
        )}
      >
        {/* Limited Hold & Drag Right-Edge Resize Handle */}
        {onResizeWidth && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuemin={SIDEBAR_WIDTH_BOUNDS.min}
            aria-valuemax={SIDEBAR_WIDTH_BOUNDS.max}
            aria-valuenow={widthPx}
            tabIndex={0}
            onPointerDown={handleResizePointerDown}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                onResizeWidth(widthPx + 20);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                onResizeWidth(widthPx - 20);
              }
            }}
            title="Drag to resize sidebar"
            className="hidden lg:flex absolute inset-y-0 right-0 z-30 w-2 translate-x-1/2 cursor-col-resize items-center justify-center touch-none select-none group outline-none"
          >
            <div
              className={cn(
                "h-full w-0.5 transition-colors",
                isDraggingWidth
                  ? "bg-[#10a37f]"
                  : "bg-transparent group-hover:bg-[#10a37f]/65 group-focus-visible:bg-[#10a37f]"
              )}
            />
          </div>
        )}
        {/* Top Row */}
        <div className="flex h-13 items-center justify-between px-3">
          <button
            type="button"
            onClick={() => {
              onSelectFolderFilter(null);
              onNewChat();
              onCloseMobile();
            }}
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
          >
            <AdlixMark className="h-5 w-5" />
            <span className="font-display">Adlix</span>
          </button>

          <button
            type="button"
            onClick={onCollapseDesktop}
            aria-label="Close sidebar"
            title="Close sidebar (Ctrl+Shift+S)"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        {/* Primary Quick Actions */}
        <div className="space-y-0.5 px-2.5 pb-2">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onCloseMobile();
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
          >
            <SquarePen className="h-4 w-4 text-[var(--muted-foreground)]" />
            New chat
          </button>
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13px] text-[var(--foreground)]/90 hover:bg-[var(--surface-hover)] transition-colors"
          >
            <span className="flex items-center gap-2.5">
              <Search className="h-4 w-4 text-[var(--muted-foreground)]" />
              Search chats
            </span>
            <kbd className="font-mono text-[10px] text-[var(--muted-foreground)]">Ctrl+K</kbd>
          </button>
        </div>

        {/* Scrollable History & Projects */}
        <div className="flex-1 overflow-y-auto px-2.5 py-1">
          {/* Projects / Folders */}
          <div className="mb-3">
            <div className="flex items-center justify-between px-2 py-1">
              <button
                type="button"
                onClick={() => setProjectsExpanded((v) => !v)}
                className="flex items-center gap-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
              >
                <ChevronRight
                  className={cn(
                    "h-3 w-3 transition-transform duration-150",
                    projectsExpanded && "rotate-90"
                  )}
                />
                <span>Projects</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setProjectsExpanded(true);
                  setShowNewFolderForm((v) => !v);
                }}
                aria-label="Create project folder"
                className="rounded p-0.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>

            <AnimatePresence initial={false}>
              {projectsExpanded && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                >
                  {showNewFolderForm && (
                    <form
                      onSubmit={handleFolderSubmit}
                      className="mb-2 space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--background)] p-2"
                    >
                      <input
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        placeholder="Project name"
                        aria-label="Project name"
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--sidebar)] px-2 py-1 text-xs text-[var(--foreground)] outline-none focus:border-[#10a37f]"
                      />
                      <input
                        value={newFolderPrompt}
                        onChange={(e) => setNewFolderPrompt(e.target.value)}
                        placeholder="Optional instructions..."
                        aria-label="Project instructions"
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--sidebar)] px-2 py-1 text-xs text-[var(--foreground)] outline-none focus:border-[#10a37f]"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setShowNewFolderForm(false)}
                          className="rounded px-2 py-1 text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="rounded bg-[#10a37f] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0e906f]"
                        >
                          Create
                        </button>
                      </div>
                    </form>
                  )}

                  {folders.map((folder) => {
                    const selected = activeFolderFilter === folder.id;
                    return (
                      <div
                        key={folder.id}
                        className={cn(
                          "group flex items-center justify-between rounded-lg px-2 py-1.5 text-[13px] transition-colors",
                          selected
                            ? "bg-[var(--surface-elevated)] font-medium text-[var(--foreground)]"
                            : "text-[var(--foreground)]/85 hover:bg-[var(--surface-hover)]"
                        )}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onSelectFolderFilter(selected ? null : folder.id)
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <Folder className="h-3.5 w-3.5 shrink-0" style={{ color: folder.color }} />
                          <span className="truncate">{folder.name}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteFolder(folder.id)}
                          aria-label={`Delete project '${folder.name}'`}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded p-0.5 text-[var(--muted-foreground)] hover:text-rose-500"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {activeFolderFilter && (
            <div className="mb-2 flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-[11px]">
              <span className="truncate text-[var(--muted-foreground)]">
                Project:{" "}
                <strong className="text-[var(--foreground)]">
                  {folders.find((f) => f.id === activeFolderFilter)?.name || "Selected"}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => onSelectFolderFilter(null)}
                aria-label="Clear project filter"
                className="ml-1 rounded p-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {/* Pinned Chats */}
          {pinnedChats.length > 0 && (
            <div className="mb-3">
              <div className="px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground)]">
                Pinned
              </div>
              <div className="space-y-0.5">{pinnedChats.map(renderChatRow)}</div>
            </div>
          )}

          {/* Date-grouped History */}
          {(Object.keys(groupedChats) as DateBucket[]).map((bucket) => {
            const list = groupedChats[bucket];
            if (list.length === 0) return null;
            return (
              <div key={bucket} className="mb-3">
                <div className="px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground)]">
                  {bucket}
                </div>
                <div className="space-y-0.5">{list.map(renderChatRow)}</div>
              </div>
            );
          })}

          {visibleChats.length === 0 && (
            historyViewState === "skeleton" ? (
              <div
                role="status"
                aria-busy="true"
                aria-label="Loading chat history"
                data-testid="sidebar-history-skeleton"
                className="space-y-1.5 px-1 py-1.5"
              >
                {[78, 62, 86, 54, 72, 66].map((widthPct, idx) => (
                  <div
                    key={idx}
                    className="flex h-8.5 items-center rounded-lg px-2.5"
                  >
                    <div
                      className="h-3.5 animate-pulse rounded-md bg-[var(--surface-elevated)]"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div
                data-testid="sidebar-history-empty"
                className="px-2.5 py-6 text-center text-xs text-[var(--muted-foreground)]"
              >
                No chats yet. Start a conversation below.
              </div>
            )
          )}
        </div>

        {/* Footer: Server Quota + User Account / Sign In */}
        <div className="border-t border-[var(--border)] p-2.5 space-y-2">
          <SectionErrorBoundary sectionName="Allowance" compact>
            {(() => {
              const signedIn = Boolean(userEmail || userDisplayName);
              const safeUsage = signedIn
                ? normalizeUsageSummary(usage, "free")
                : usage && (usage as { plan?: string }).plan === "guest"
                  ? normalizeUsageSummary(usage, "guest")
                  : normalizeUsageSummary(null, "guest");
              const q = formatQuotaDisplay(safeUsage);
              const barPercent = Math.max(0, Math.min(100, q.usedPercent));
              const isGuestPlan = safeUsage.plan === "guest";

              return (
                <div className="relative" ref={guestAllowanceRef}>
                  <AnimatePresence>
                    {isGuestPlan && guestAllowanceOpen && (
                      <motion.div
                        role="dialog"
                        aria-label="Guest allowance details"
                        initial={{ opacity: 0, scale: 0.96, y: 6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96, y: 6 }}
                        transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute bottom-full left-0 right-0 z-50 mb-2 origin-bottom rounded-2xl border border-[var(--border)] bg-[var(--background)] p-3 shadow-2xl"
                      >
                        <div className="text-xs font-semibold text-[var(--foreground)]">
                          Guest allowance ({q.shortCounterText})
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
                          Guests get 5 free messages per day. Log in free with Google or email for higher limits and synced chats.
                        </p>
                        <div className="mt-2.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setGuestAllowanceOpen(false);
                              onOpenAuth();
                            }}
                            className="flex-1 rounded-lg bg-[#10a37f] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#0e906f] transition-colors"
                          >
                            Log in
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setGuestAllowanceOpen(false);
                              onOpenSettings("providers");
                            }}
                            className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                          >
                            BYOK
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <button
                    type="button"
                    data-testid="sidebar-allowance-button"
                    aria-expanded={isGuestPlan ? guestAllowanceOpen : undefined}
                    onClick={() => {
                      if (isGuestPlan) {
                        if (q.isLimitReached) {
                          setGuestAllowanceOpen(false);
                          onOpenAuth();
                        } else {
                          setGuestAllowanceOpen((v) => !v);
                        }
                      } else {
                        onOpenSettings("usage");
                      }
                    }}
                    aria-label={`${q.label}: ${q.shortCounterText} (${q.unitLabel})`}
                    className={cn(
                      "w-full rounded-xl border bg-[var(--background)] px-3 py-2 text-left hover:bg-[var(--surface-hover)] transition-colors",
                      q.isLimitReached ? "border-amber-500/50" : "border-[var(--border)]"
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5 text-[11px] font-medium text-[var(--foreground)]">
                      <span className={cn("truncate", q.isLimitReached && "text-amber-500")}>
                        {q.label}
                      </span>
                      <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--muted-foreground)]">
                        {q.shortCounterText}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-elevated)]">
                      <div
                        data-testid="sidebar-allowance-bar"
                        className={cn(
                          "h-full rounded-full transition-all",
                          q.isLimitReached ? "bg-amber-500" : "bg-[#10a37f]"
                        )}
                        style={{ width: `${barPercent}%` }}
                      />
                    </div>
                    {isGuestPlan && q.isLimitReached && (
                      <p className="mt-1.5 text-[10.5px] leading-snug text-[var(--muted-foreground)]">
                        Log in free or add your own API key (BYOK) to continue.
                      </p>
                    )}
                  </button>
                </div>
              );
            })()}
          </SectionErrorBoundary>

          {userEmail || userDisplayName ? (
            <div className="relative" ref={profileMenuRef}>
              <AnimatePresence>
                {profileMenuOpen && (
                  <motion.div
                    role="menu"
                    aria-label="User profile menu"
                    initial={{ opacity: 0, scale: 0.96, y: 6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 6 }}
                    transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute bottom-full left-0 right-0 z-50 mb-2 origin-bottom rounded-2xl border border-[var(--border)] bg-[var(--background)] p-1.5 shadow-2xl"
                  >
                    <div className="px-2.5 py-2 border-b border-[var(--border)] mb-1">
                      <div className="truncate text-xs font-semibold text-[var(--foreground)]">
                        {userDisplayName || userEmail}
                      </div>
                      {userEmail && (
                        <div className="truncate text-[11px] text-[var(--muted-foreground)]">
                          {userEmail}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={avatarBusy}
                      onClick={() => avatarInputRef.current?.click()}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-50"
                    >
                      <UserIcon className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      {avatarBusy ? "Uploading photo..." : "Change photo"}
                    </button>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void handleAvatarFile(file);
                      }}
                    />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onOpenSettings("general");
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                    >
                      <Settings className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      Settings
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onOpenSettings("usage");
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                    >
                      <Gauge className="h-3.5 w-3.5 text-[var(--muted-foreground)]" />
                      Usage & quota
                    </button>
                    <div className="my-1 border-t border-[var(--border)]" />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={signingOut}
                      onClick={async () => {
                        setSigningOut(true);
                        try {
                          await onSignOut();
                          setProfileMenuOpen(false);
                          onCloseMobile();
                        } finally {
                          setSigningOut(false);
                        }
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-rose-400 hover:bg-rose-500/10 transition-colors disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      {signingOut ? "Logging out..." : "Log out"}
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                aria-label="Account profile menu"
                className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-[var(--surface-hover)] transition-colors"
              >
                {(avatarOverride || userAvatarUrl) && !avatarLoadError ? (
                  <img
                    src={avatarOverride || userAvatarUrl || ""}
                    alt={userDisplayName || userEmail || "User avatar"}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarLoadError(true)}
                    className="h-8 w-8 shrink-0 rounded-full border border-[var(--border)] object-cover"
                  />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#10a37f] text-xs font-semibold text-white">
                    {(userDisplayName || userEmail)?.[0]?.toUpperCase() || (
                      <UserIcon className="h-3.5 w-3.5" />
                    )}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-[var(--foreground)]">
                    {userDisplayName || userEmail}
                  </div>
                  <div className="truncate text-[11px] text-[var(--muted-foreground)]">
                    "Free"
                  </div>
                </div>
                <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--muted-foreground)]" />
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--surface-elevated)] px-3 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                >
                  <LogIn className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Sign in free</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenSettings("general")}
                  aria-label="Open Settings"
                  title="Settings (Ctrl+,)"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
                >
                  <Settings className="h-4 w-4" />
                </button>
              </div>
              {usage?.plan === "guest" && formatQuotaDisplay(usage).isLimitReached && (
                <button
                  type="button"
                  onClick={() => onOpenSettings("providers")}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[#10a37f]" />
                  Add own API key (BYOK)
                </button>
              )}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
