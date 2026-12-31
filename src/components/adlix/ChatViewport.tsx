"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  PanelRight,
  Pencil,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { ChatMessage } from "@/lib/store/types";
import { AdlixMark } from "./Sidebar";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { platformAdapter } from "@/platform/adapter";
import { cn, sanitizeHref } from "@/lib/utils";

interface ChatViewportProps {
  messages: ChatMessage[];
  siblingsByMessageId: Record<string, { index: number; total: number; siblingIds: string[] }>;
  isStreaming: boolean;
  streamingMessageId: string | null;
  temporaryChat: boolean;
  onSelectBranch: (parentId: string | null, messageId: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onRegenerate: (assistantMessageId: string) => void;
  onReact: (messageId: string, reaction: "like" | "dislike") => void;
  onOpenInCanvas: (opts: {
    title: string;
    docType: "code" | "markdown";
    language: string;
    content: string;
  }) => void;
  onQuickPrompt: (prompt: string, enableSearch?: boolean) => void;
}

const STARTER_PROMPTS = [
  {
    title: "Debug or architect code",
    prompt: "Write a clean TypeScript rate-limiter utility using a sliding window and explain edge cases.",
  },
  {
    title: "Search live web sources",
    prompt: "Summarize the latest breakthroughs in open-weight reasoning models.",
    webSearch: true,
  },
  {
    title: "Draft in Canvas",
    prompt: "Draft a concise product launch announcement for a developer productivity tool.",
  },
  {
    title: "Compare options clearly",
    prompt: "Compare PostgreSQL row-level security vs application-layer authorization with trade-offs.",
  },
];

export function ChatViewport({
  messages,
  siblingsByMessageId,
  isStreaming,
  streamingMessageId,
  temporaryChat,
  onSelectBranch,
  onEditMessage,
  onRegenerate,
  onReact,
  onOpenInCanvas,
  onQuickPrompt,
}: ChatViewportProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: isStreaming ? "auto" : "smooth" });
  }, [messages.length, isStreaming]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleCopy = async (id: string, text: string) => {
    const ok = await platformAdapter.copyText(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    }
  };

  const handleSpeak = (id: string, text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (speakingId === id) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/[#`*]/g, ""));
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    setSpeakingId(id);
    window.speechSynthesis.speak(utterance);
  };

  if (messages.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-8">
        {temporaryChat && (
          <div className="mb-6 max-w-md rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface-elevated)]/60 px-4 py-3 text-center text-xs text-[var(--muted-foreground)]">
            <p className="font-medium text-[var(--foreground)]">Temporary Chat</p>
            <p className="mt-1 leading-relaxed">
              This chat will not appear in your history or update memory. Upstream AI providers may still apply their own retention policies.
            </p>
          </div>
        )}

        <div className="flex flex-col items-center text-center max-w-2xl">
          <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground)]">
            <AdlixMark className="h-5 w-5" />
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--foreground)] text-balance">
            What can I help with?
          </h1>

          <div className="mt-7 grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-2">
            {STARTER_PROMPTS.map((item) => (
              <button
                key={item.title}
                type="button"
                onClick={() => onQuickPrompt(item.prompt, item.webSearch)}
                className="group flex flex-col items-start rounded-2xl border border-[var(--border)] bg-[var(--background)] px-4 py-3 text-left hover:bg-[var(--surface-elevated)] transition-colors"
              >
                <span className="text-xs font-medium text-[var(--foreground)]">
                  {item.title}
                </span>
                <span className="mt-1 line-clamp-2 text-xs text-[var(--muted-foreground)]">
                  {item.prompt}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        {temporaryChat && (
          <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-elevated)]/50 px-3.5 py-2 text-center text-xs text-[var(--muted-foreground)]">
            Temporary Chat · Excluded from history and cross-chat memory
          </div>
        )}

        {messages.map((msg) => {
          const branch = siblingsByMessageId[msg.id];
          const isCurrentlyStreaming = isStreaming && msg.id === streamingMessageId;

          if (msg.role === "user") {
            return (
              <div key={msg.id} className="group flex flex-col items-end">
                {editingId === msg.id ? (
                  <div className="w-full max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
                    <textarea
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      rows={3}
                      aria-label="Edit message"
                      className="w-full resize-none bg-transparent text-[15px] text-[var(--foreground)] outline-none"
                    />
                    <div className="mt-2 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editDraft.trim()) {
                            onEditMessage(msg.id, editDraft.trim());
                          }
                          setEditingId(null);
                        }}
                        className="rounded-lg bg-[var(--foreground)] px-3 py-1.5 text-xs font-medium text-[var(--background)] hover:opacity-90"
                      >
                        Save & Submit
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="max-w-[85%] space-y-2">
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {msg.attachments.map((att) =>
                          att.mimeType.startsWith("image/") && att.dataUrl ? (
                            <img
                              key={att.id}
                              src={att.dataUrl}
                              alt={att.name}
                              className="max-h-48 rounded-xl border border-[var(--border)] object-cover"
                            />
                          ) : (
                            <div
                              key={att.id}
                              className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-xs text-[var(--foreground)]"
                            >
                              <FileText className="h-3.5 w-3.5 text-[#10a37f]" />
                              <span className="max-w-[160px] truncate">{att.name}</span>
                            </div>
                          )
                        )}
                      </div>
                    )}

                    <div className="rounded-3xl bg-[var(--user-bubble)] px-4 py-2.5 text-[15px] leading-relaxed text-[var(--foreground)] whitespace-pre-wrap">
                      {msg.content}
                    </div>

                    <div className="flex items-center justify-end gap-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity no-print">
                      {branch && branch.total > 1 && (
                        <div className="flex items-center gap-0.5 text-xs text-[var(--muted-foreground)] tabular-nums">
                          <button
                            type="button"
                            disabled={branch.index === 0}
                            onClick={() =>
                              onSelectBranch(msg.parentId, branch.siblingIds[branch.index - 1])
                            }
                            aria-label="Previous prompt version"
                            className="rounded p-1 hover:bg-[var(--surface-hover)] disabled:opacity-30"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                          </button>
                          <span>
                            {branch.index + 1} / {branch.total}
                          </span>
                          <button
                            type="button"
                            disabled={branch.index === branch.total - 1}
                            onClick={() =>
                              onSelectBranch(msg.parentId, branch.siblingIds[branch.index + 1])
                            }
                            aria-label="Next prompt version"
                            className="rounded p-1 hover:bg-[var(--surface-hover)] disabled:opacity-30"
                          >
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(msg.id);
                          setEditDraft(msg.content);
                        }}
                        aria-label="Edit message"
                        className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        aria-label="Copy prompt"
                        className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      >
                        {copiedId === msg.id ? (
                          <Check className="h-3.5 w-3.5 text-[#10a37f]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          }

          return (
            <div key={msg.id} className="group flex items-start gap-3.5">
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)]">
                <AdlixMark className="h-4 w-4" />
              </div>

              <div className="min-w-0 flex-1 space-y-2.5">
                {msg.searchError && (
                  <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-500">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{msg.searchError} (Answer generated without live web sources.)</span>
                  </div>
                )}

                {msg.sources && msg.sources.length > 0 && (
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]/50 p-2.5">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted-foreground)]">
                      <Globe className="h-3 w-3 text-[#10a37f]" />
                      <span>Sources verified via Tavily Search</span>
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {msg.sources.map((src, idx) => (
                        <a
                          key={src.url}
                          href={sanitizeHref(src.url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[var(--foreground)]">
                              [{idx + 1}] {src.title}
                            </div>
                            <div className="truncate text-[10px] text-[var(--muted-foreground)]">
                              {src.domain}
                            </div>
                          </div>
                          <ExternalLink className="h-3 w-3 shrink-0 text-[var(--muted-foreground)]" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {msg.content ? (
                  <MarkdownRenderer content={msg.content} onOpenInCanvas={onOpenInCanvas} />
                ) : isCurrentlyStreaming ? (
                  <div className="flex items-center gap-2 py-2 text-xs text-[var(--muted-foreground)]">
                    <Code2 className="h-4 w-4 animate-spin text-[#10a37f]" />
                    <span>Thinking...</span>
                  </div>
                ) : null}

                {/* Assistant Action Bar & Clean Unboxed Attribution */}
                {!isCurrentlyStreaming && msg.content && (
                  <div className="no-print flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        aria-label="Copy response"
                        title="Copy"
                        className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      >
                        {copiedId === msg.id ? (
                          <Check className="h-3.5 w-3.5 text-[#10a37f]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSpeak(msg.id, msg.content)}
                        aria-label={speakingId === msg.id ? "Stop reading aloud" : "Read aloud"}
                        title="Read aloud"
                        className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      >
                        {speakingId === msg.id ? (
                          <VolumeX className="h-3.5 w-3.5 text-[#10a37f]" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onReact(msg.id, "like")}
                        aria-label="Like response"
                        aria-pressed={msg.reaction === "like"}
                        className={cn(
                          "rounded-lg p-1.5 hover:bg-[var(--surface-hover)]",
                          msg.reaction === "like"
                            ? "text-[#10a37f]"
                            : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        )}
                      >
                        <ThumbsUp className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onReact(msg.id, "dislike")}
                        aria-label="Dislike response"
                        aria-pressed={msg.reaction === "dislike"}
                        className={cn(
                          "rounded-lg p-1.5 hover:bg-[var(--surface-hover)]",
                          msg.reaction === "dislike"
                            ? "text-rose-500"
                            : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        )}
                      >
                        <ThumbsDown className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onRegenerate(msg.id)}
                        aria-label="Regenerate response"
                        title="Regenerate"
                        className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onOpenInCanvas({
                            title: "Response draft",
                            docType: "markdown",
                            language: "markdown",
                            content: msg.content,
                          })
                        }
                        aria-label="Open response in Canvas"
                        title="Open in Canvas"
                        className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                      >
                        <PanelRight className="h-3.5 w-3.5" />
                      </button>

                      {branch && branch.total > 1 && (
                        <div className="ml-1 flex items-center gap-0.5 text-xs text-[var(--muted-foreground)] tabular-nums">
                          <button
                            type="button"
                            disabled={branch.index === 0}
                            onClick={() =>
                              onSelectBranch(msg.parentId, branch.siblingIds[branch.index - 1])
                            }
                            aria-label="Previous response branch"
                            className="rounded p-1 hover:bg-[var(--surface-hover)] disabled:opacity-30"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                          </button>
                          <span>
                            {branch.index + 1} / {branch.total}
                          </span>
                          <button
                            type="button"
                            disabled={branch.index === branch.total - 1}
                            onClick={() =>
                              onSelectBranch(msg.parentId, branch.siblingIds[branch.index + 1])
                            }
                            aria-label="Next response branch"
                            className="rounded p-1 hover:bg-[var(--surface-hover)] disabled:opacity-30"
                          >
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {msg.modelUsed && (
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)]">
                        <span>{msg.providerUsed}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{msg.modelUsed}</span>
                        {msg.isEstimated && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>est.</span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
