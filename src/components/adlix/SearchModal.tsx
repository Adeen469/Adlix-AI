"use client";

import React, { useMemo, useState } from "react";
import { MessageSquare, Search } from "lucide-react";
import type { Conversation } from "@/lib/store/types";
import { Dialog } from "@/components/ui/Dialog";

interface SearchModalProps {
  open: boolean;
  onClose: () => void;
  conversations: Conversation[];
  onSelectConversation: (id: string) => void;
}

export function SearchModal({
  open,
  onClose,
  conversations,
  onSelectConversation,
}: SearchModalProps) {
  const [query, setQuery] = useState("");

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const active = conversations.filter((c) => !c.isArchived);
    if (!q) return active.slice(0, 12);

    return active.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  }, [conversations, query]);

  return (
    <Dialog open={open} onClose={onClose} title="Search chats" maxWidthClass="max-w-lg">
      <div className="p-4 space-y-3">
        <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2">
          <Search className="h-4 w-4 text-[var(--muted-foreground)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversation titles and messages..."
            aria-label="Search chats input"
            className="w-full bg-transparent text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
          />
        </div>

        <div className="max-h-72 space-y-1 overflow-y-auto">
          {results.map((c) => {
            const matchMsg = query.trim()
              ? c.messages.find((m) =>
                  m.content.toLowerCase().includes(query.trim().toLowerCase())
                )
              : undefined;

            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onSelectConversation(c.id);
                  onClose();
                }}
                className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--surface-hover)] transition-colors"
              >
                <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-[var(--muted-foreground)]" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-[var(--foreground)]">
                    {c.title}
                  </div>
                  {matchMsg && (
                    <div className="mt-0.5 line-clamp-1 text-xs text-[var(--muted-foreground)]">
                      {matchMsg.content}
                    </div>
                  )}
                </div>
              </button>
            );
          })}

          {results.length === 0 && (
            <div className="py-8 text-center text-xs text-[var(--muted-foreground)]">
              No matching conversations found.
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
