"use client";

import React, { useState } from "react";
import { Check, Copy, Link2, Trash2 } from "lucide-react";
import type { Conversation } from "@/lib/store/types";
import { resolveActiveBranch } from "@/lib/store/chatStore";
import { createShareSnapshot, revokeShareSnapshot } from "@/lib/api/client";
import { platformAdapter } from "@/platform/adapter";
import { Dialog } from "@/components/ui/Dialog";

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  conversation: Conversation | null;
  accessToken?: string;
  onShareCreated: (conversationId: string, shareId: string, shareToken: string) => void;
  onShareRevoked: (conversationId: string) => void;
  onNotify: (type: "success" | "error", text: string) => void;
}

export function ShareModal({
  open,
  onClose,
  conversation,
  accessToken,
  onShareCreated,
  onShareRevoked,
  onNotify,
}: ShareModalProps) {
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!conversation) return null;

  const shareUrl =
    conversation.shareToken && typeof window !== "undefined"
      ? `${window.location.origin}/share/?token=${encodeURIComponent(conversation.shareToken)}`
      : "";

  const handleCreate = async () => {
    setLoading(true);
    try {
      const { path } = resolveActiveBranch(
        conversation.messages,
        conversation.activeBranchByParent
      );
      if (path.length === 0) {
        onNotify("error", "Cannot share an empty conversation.");
        setLoading(false);
        return;
      }

      const res = await createShareSnapshot(
        {
          conversationId: conversation.id,
          title: conversation.title,
          messages: path.map((m) => ({
            role: m.role,
            content: m.content,
            createdAt: m.createdAt,
            modelUsed: m.modelUsed,
            sources: m.sources?.map((s) => ({
              title: s.title,
              url: s.url,
              domain: s.domain,
            })),
          })),
        },
        accessToken
      );

      onShareCreated(conversation.id, res.id, res.token);
      onNotify("success", "Read-only share snapshot created.");
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to share chat.");
    } finally {
      setLoading(false);
    }
  };

  const handleRevoke = async () => {
    if (!conversation.shareId) return;
    setLoading(true);
    try {
      await revokeShareSnapshot(conversation.shareId, accessToken);
      onShareRevoked(conversation.id);
      onNotify("success", "Share link revoked.");
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to revoke share link.");
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    const ok = await platformAdapter.copyText(shareUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Share link to chat"
      description="Creates a read-only snapshot excluding your memories, instructions, and private attachments."
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4 p-5">
        {shareUrl ? (
          <>
            <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2">
              <Link2 className="h-4 w-4 shrink-0 text-[#10a37f]" />
              <input
                readOnly
                value={shareUrl}
                aria-label="Share URL"
                className="w-full bg-transparent font-mono text-xs text-[var(--foreground)] outline-none"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={handleRevoke}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 px-3 py-2 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Revoke link
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#10a37f] px-4 py-2 text-xs font-medium text-white hover:bg-[#0e906f]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied link" : "Copy link"}
              </button>
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
              Anyone with this high-entropy URL will be able to read a static snapshot of{" "}
              <strong className="text-[var(--foreground)]">{conversation.title}</strong>.
            </p>
            <button
              type="button"
              disabled={loading}
              onClick={handleCreate}
              className="w-full rounded-xl bg-[#10a37f] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0e906f] disabled:opacity-50"
            >
              {loading ? "Creating snapshot..." : "Create public share link"}
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
