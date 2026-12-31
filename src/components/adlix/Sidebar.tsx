"use client";

import React, { useMemo, useState } from "react";
import {
  Archive,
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
  Share,
  SquarePen,
  Trash2,
  LogIn,
  User as UserIcon,
} from "lucide-react";
import type { Conversation, FolderProject } from "@/lib/store/types";
import type { UsageSummary } from "@/shared/contracts";
import { cn, getDateBucket, type DateBucket } from "@/lib/utils";

interface SidebarProps {
  open: boolean;
  onCloseMobile: () => void;
  onCollapseDesktop: () => void;
  conversations: Conversation[];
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
  onMoveToFolder: (id: string, folderId: string | null) => void;
  onExportMarkdown: (id: string) => void;
  onExportPdf: (id: string) => void;
  onShareConversation: (id: string) => void;
  usage: UsageSummary | null;
  userEmail: string | null;
  onOpenAuth: () => void;
  onOpenSettings: (tab?: string) => void;
}

export function AdlixMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3L4 19h4.2l1.6-3.5h4.4L15.8 19H20L12 3z" />
      <path d="M10.7 12.2L12 9.2l1.3 3" />
    </svg>
  );
}

export function Sidebar({
  open,
  onCloseMobile,
  onCollapseDesktop,
  conversations,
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
  onMoveToFolder,
  onExportMarkdown,
  onExportPdf,
  onShareConversation,
  usage,
  userEmail,
  onOpenAuth,
  onOpenSettings,
}: SidebarProps) {
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderPrompt, setNewFolderPrompt] = useState("");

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

    if (renamingId === conv.id) {
      return (
        <form
          key={conv.id}
          onSubmit={(e) => {
            e.preventDefault();
            if (renameDraft.trim()) {
              onRenameConversation(conv.id, renameDraft.trim());
            }
            setRenamingId(null);
          }}
          className="px-2 py-1"
        >
          <input
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => setRenamingId(null)}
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
            ? "bg-[var(--surface-elevated)] text-[var(--foreground)]"
            : "text-[var(--foreground)]/85 hover:bg-[var(--surface-hover)]"
        )}
      >
        <button
          type="button"
          onClick={() => {
            onSelectConversation(conv.id);
            onCloseMobile();
          }}
          className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-[13px]"
        >
          {conv.isPinned && <Pin className="h-3 w-3 shrink-0 text-[#10a37f]" />}
          <span className="truncate">{conv.title}</span>
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpenId(isMenuOpen ? null : conv.id);
          }}
          aria-label={`Options for '${conv.title}'`}
          className={cn(
            "mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-opacity",
            isMenuOpen || isActive ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100"
          )}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        {isMenuOpen && (
          <div
            className="absolute right-1 top-full z-30 mt-1 w-48 rounded-xl border border-[var(--border)] bg-[var(--background)] p-1 shadow-xl"
            onMouseLeave={() => setMenuOpenId(null)}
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
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Chat navigation"
        className={cn(
          "no-print fixed inset-y-0 left-0 z-40 flex w-[260px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar)] transition-transform duration-200 md:static",
          open ? "translate-x-0" : "-translate-x-full md:hidden"
        )}
      >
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

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onCollapseDesktop}
              aria-label="Close sidebar"
              title="Close sidebar (Ctrl+Shift+S)"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                onNewChat();
                onCloseMobile();
              }}
              aria-label="New chat"
              title="New chat (Ctrl+Shift+O)"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
            >
              <SquarePen className="h-4 w-4" />
            </button>
          </div>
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
              <span className="text-[11px] font-medium text-[var(--muted-foreground)]">
                Projects
              </span>
              <button
                type="button"
                onClick={() => setShowNewFolderForm((v) => !v)}
                aria-label="Create project folder"
                className="rounded p-0.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>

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
          </div>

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
            <div className="px-2.5 py-6 text-center text-xs text-[var(--muted-foreground)]">
              No chats yet. Start a conversation below.
            </div>
          )}
        </div>

        {/* Footer: Server Quota + User Account / Sign In */}
        <div className="border-t border-[var(--border)] p-2.5 space-y-2">
          {usage && (
            <button
              type="button"
              onClick={() => onOpenSettings("usage")}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-left hover:bg-[var(--surface-hover)] transition-colors"
            >
              <div className="flex items-center justify-between text-[11px] font-medium text-[var(--foreground)]">
                <span>{usage.plan === "guest" ? "Guest allowance" : "Free 5h quota"}</span>
                <span className="font-mono tabular-nums text-[var(--muted-foreground)]">
                  {usage.quota.remaining.toLocaleString()} / {usage.quota.limit.toLocaleString()}{" "}
                  {usage.quota.unit === "messages" ? "msgs" : "tok"}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-elevated)]">
                <div
                  className="h-full rounded-full bg-[#10a37f] transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((usage.quota.remaining / Math.max(1, usage.quota.limit)) * 100)
                    )}%`,
                  }}
                />
              </div>
            </button>
          )}

          {userEmail ? (
            <button
              type="button"
              onClick={() => onOpenSettings("general")}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--surface-hover)] transition-colors"
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#10a37f] text-xs font-semibold text-white">
                {userEmail[0]?.toUpperCase() || <UserIcon className="h-3.5 w-3.5" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-[var(--foreground)]">
                  {userEmail}
                </div>
                <div className="text-[11px] text-[var(--muted-foreground)]">
                  Free · Synced
                </div>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--surface-elevated)] px-3 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
            >
              <LogIn className="h-3.5 w-3.5" />
              Sign in or create free account
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
