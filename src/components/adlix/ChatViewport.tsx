"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Eraser,
  ExternalLink,
  FilePenLine,
  FileText,
  Globe,
  LogOut,
  MessageSquareDashed,
  PanelRight,
  Pencil,
  RefreshCw,
  Scale,
  Split,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ChatMessage } from "@/lib/store/types";
import type { ModelCatalogItem } from "@/shared/contracts";
import { AdlixMark } from "./Sidebar";
import { MarkdownRenderer } from "./MarkdownRenderer";
import {
  BlurFade,
  DotPattern,
  SpotlightCard,
  TextShimmer,
} from "@/components/ui/motion-kit";
import { ActionTooltip } from "@/components/ui/Tooltip";
import { platformAdapter } from "@/platform/adapter";
import { cn, sanitizeHref } from "@/lib/utils";

interface ChatViewportProps {
  messages: ChatMessage[];
  siblingsByMessageId: Record<string, { index: number; total: number; siblingIds: string[] }>;
  isStreaming: boolean;
  streamingMessageId: string | null;
  temporaryChat: boolean;
  isSignedIn: boolean;
  models: ModelCatalogItem[];
  composerSlot?: React.ReactNode;
  bannerSlot?: React.ReactNode;
  onSelectBranch: (parentId: string | null, messageId: string) => void;
  onEditMessage: (messageId: string, newContent: string) => void;
  onRegenerate: (assistantMessageId: string, overrideModelId?: string) => void;
  onReact: (messageId: string, reaction: "like" | "dislike") => void;
  onBranchInNewChat?: (assistantMessageId: string) => void;
  onClearTemporaryChat?: () => void;
  onExitTemporaryChat?: () => void;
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
    title: "Debug code",
    prompt: "Write a clean TypeScript rate-limiter utility using a sliding window and explain edge cases.",
    icon: Code2,
  },
  {
    title: "Search live web",
    prompt: "Summarize the latest breakthroughs in open-weight reasoning models.",
    webSearch: true,
    icon: Globe,
  },
  {
    title: "Draft in Canvas",
    prompt: "Draft a concise product launch announcement for a developer productivity tool.",
    icon: FilePenLine,
  },
  {
    title: "Compare options",
    prompt: "Compare PostgreSQL row-level security vs application-layer authorization with trade-offs.",
    icon: Scale,
  },
];

const GEMINI_TEMP_PROMPTS = [
  {
    title: "Explain simply",
    prompt: "Explain how zero-knowledge proofs work using an everyday analogy.",
  },
  {
    title: "Draft an email",
    prompt: "Write a crisp follow-up email after a technical architecture review.",
  },
  {
    title: "Review code",
    prompt: "Give me a quick checklist for reviewing async TypeScript code for race conditions.",
  },
  {
    title: "Brainstorm",
    prompt: "Give me 5 creative names and taglines for a privacy-first note taking app.",
  },
];

export function ChatViewport({
  messages,
  siblingsByMessageId,
  isStreaming,
  streamingMessageId,
  temporaryChat,
  isSignedIn,
  models,
  composerSlot,
  bannerSlot,
  onSelectBranch,
  onEditMessage,
  onRegenerate,
  onReact,
  onBranchInNewChat,
  onClearTemporaryChat,
  onExitTemporaryChat,
  onOpenInCanvas,
  onQuickPrompt,
}: ChatViewportProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [retryMenuMsgId, setRetryMenuMsgId] = useState<string | null>(null);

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

  useEffect(() => {
    if (!retryMenuMsgId) return;
    const close = () => setRetryMenuMsgId(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRetryMenuMsgId(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [retryMenuMsgId]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distFromBottom > 140);
  };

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
    if (temporaryChat) {
      return (
        <div className="relative flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-8">
          <DotPattern className="opacity-70" />
          <div className="relative z-10 flex w-full max-w-2xl flex-col items-center text-center">
            <BlurFade delay={0} yOffset={6}>
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--temp-border)] bg-[var(--temp-accent-soft)] text-[var(--temp-accent)] shadow-xs">
                <MessageSquareDashed className="h-5 w-5" />
              </div>
            </BlurFade>
            <BlurFade delay={0.04} yOffset={6}>
              <h1 className="font-display text-3xl sm:text-4xl font-medium tracking-tight text-[var(--foreground)] text-balance">
                Temporary chat
              </h1>
            </BlurFade>
            <BlurFade delay={0.07} yOffset={6}>
              <p className="mt-2.5 max-w-md text-xs sm:text-sm leading-relaxed text-[var(--muted-foreground)]">
                Temporary chats don&apos;t appear in Recent Chats or Saved Memory, and aren&apos;t used to personalize your experience.
              </p>
            </BlurFade>

            {bannerSlot && (
              <BlurFade delay={0.09} yOffset={6} className="mt-5 w-full">
                {bannerSlot}
              </BlurFade>
            )}

            {composerSlot && (
              <BlurFade delay={0.1} yOffset={8} className="mt-6 w-full">
                {composerSlot}
              </BlurFade>
            )}

            <BlurFade delay={0.13} yOffset={6} className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {GEMINI_TEMP_PROMPTS.map((item) => (
                <motion.button
                  key={item.title}
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.98 }}
                  transition={{ duration: 0.14 }}
                  onClick={() => onQuickPrompt(item.prompt)}
                  className="rounded-full border border-[var(--temp-border)] bg-[var(--temp-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--temp-bubble)] transition-colors whitespace-nowrap"
                >
                  {item.title}
                </motion.button>
              ))}
            </BlurFade>

            <p className="mt-5 text-[11px] text-[var(--muted-foreground)]">
              Upstream AI providers may still apply their own temporary retention policies.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="relative flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-8">
        <DotPattern />
        <div className="relative z-10 flex w-full max-w-2xl flex-col items-center text-center">
          <BlurFade delay={0} yOffset={6}>
            <div className="mb-4 h-11 w-11 overflow-hidden rounded-full border border-[var(--border)] shadow-xs">
              <AdlixMark className="h-full w-full" />
            </div>
          </BlurFade>
          <BlurFade delay={0.04} yOffset={6}>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--foreground)] text-balance">
              What can I help with?
            </h1>
          </BlurFade>

          {bannerSlot && (
            <BlurFade delay={0.07} yOffset={6} className="mt-5 w-full">
              {bannerSlot}
            </BlurFade>
          )}

          {composerSlot && (
            <BlurFade delay={0.09} yOffset={8} className="mt-6 w-full">
              {composerSlot}
            </BlurFade>
          )}

          <BlurFade
            delay={0.12}
            yOffset={8}
            className="mt-4 grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {STARTER_PROMPTS.map((item) => {
              const Icon = item.icon;
              return (
                <SpotlightCard
                  key={item.title}
                  onClick={() => onQuickPrompt(item.prompt, item.webSearch)}
                >
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
                    <Icon className="h-3.5 w-3.5 text-[#10a37f] shrink-0" />
                    <span>{item.title}</span>
                  </div>
                  <span className="mt-1 line-clamp-1 text-xs text-[var(--muted-foreground)]">
                    {item.prompt}
                  </span>
                </SpotlightCard>
              );
            })}
          </BlurFade>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex-1 overflow-hidden flex flex-col">
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 py-6"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
          {temporaryChat && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--temp-border)] bg-[var(--temp-surface)] px-3.5 py-2 text-xs text-[var(--muted-foreground)]">
              <span className="flex items-center gap-2 text-[var(--foreground)]">
                <MessageSquareDashed className="h-3.5 w-3.5 text-[var(--temp-accent)]" />
                <span>Temporary chat · Not saved to history or memory</span>
              </span>
              <div className="flex items-center gap-1.5">
                {onClearTemporaryChat && (
                  <button
                    type="button"
                    onClick={onClearTemporaryChat}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--temp-bubble)] hover:text-[var(--foreground)] transition-colors"
                  >
                    <Eraser className="h-3 w-3" />
                    Clear
                  </button>
                )}
                {onExitTemporaryChat && (
                  <button
                    type="button"
                    onClick={onExitTemporaryChat}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--temp-accent)] hover:bg-[var(--temp-accent-soft)] transition-colors"
                  >
                    <LogOut className="h-3 w-3" />
                    Exit
                  </button>
                )}
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const branch = siblingsByMessageId[msg.id];
            const isCurrentlyStreaming = isStreaming && msg.id === streamingMessageId;

            if (msg.role === "user") {
              return (
                <motion.div
                  key={msg.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="group flex flex-col items-end"
                >
                  {editingId === msg.id ? (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.98 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                      className={cn(
                        "w-full max-w-xl rounded-2xl border p-3",
                        temporaryChat
                          ? "border-[var(--temp-border)] bg-[var(--temp-surface)]"
                          : "border-[var(--border)] bg-[var(--surface-elevated)]"
                      )}
                    >
                      <textarea
                        autoFocus
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setEditingId(null);
                          } else if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            if (editDraft.trim()) {
                              onEditMessage(msg.id, editDraft.trim());
                            }
                            setEditingId(null);
                          }
                        }}
                        rows={3}
                        aria-label="Edit message"
                        className="w-full resize-none bg-transparent text-[15px] text-[var(--foreground)] outline-none"
                      />
                      <div className="mt-2 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] transition-colors"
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
                          className="rounded-lg bg-[var(--foreground)] px-3 py-1.5 text-xs font-medium text-[var(--background)] hover:opacity-90 transition-opacity"
                        >
                          Save & Submit
                        </button>
                      </div>
                    </motion.div>
                  ) : (
                    <div className="max-w-[85%] space-y-2">
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-2">
                          {msg.attachments.map((att) =>
                            (att.mimeType || "").startsWith("image/") && att.dataUrl ? (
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

                      <div
                        className={cn(
                          "px-4 py-2.5 text-[15px] leading-relaxed text-[var(--foreground)] whitespace-pre-wrap transition-colors duration-200",
                          temporaryChat
                            ? "rounded-[24px] bg-[var(--temp-bubble)]"
                            : "rounded-3xl bg-[var(--user-bubble)]"
                        )}
                      >
                        {msg.content}
                      </div>

                      <div className="flex items-center justify-end gap-1.5 no-print">
                        {branch && branch.total > 1 && (
                          <div className="flex items-center gap-0.5 text-xs text-[var(--muted-foreground)] tabular-nums">
                            <button
                              type="button"
                              disabled={isStreaming || branch.index === 0}
                              onClick={() =>
                                onSelectBranch(msg.parentId, branch.siblingIds[branch.index - 1])
                              }
                              aria-label="Previous prompt version"
                              className="rounded p-1 hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-30 transition-colors"
                            >
                              <ChevronLeft className="h-3.5 w-3.5" />
                            </button>
                            <span>
                              {branch.index + 1} / {branch.total}
                            </span>
                            <button
                              type="button"
                              disabled={isStreaming || branch.index === branch.total - 1}
                              onClick={() =>
                                onSelectBranch(msg.parentId, branch.siblingIds[branch.index + 1])
                              }
                              aria-label="Next prompt version"
                              className="rounded p-1 hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-30 transition-colors"
                            >
                              <ChevronRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                        <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150">
                          <ActionTooltip label="Edit message" side="bottom">
                            <button
                              type="button"
                              disabled={isStreaming}
                              onClick={() => {
                                setEditingId(msg.id);
                                setEditDraft(msg.content);
                              }}
                              aria-label="Edit message"
                              className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-40 transition-colors"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          </ActionTooltip>
                          <ActionTooltip label={copiedId === msg.id ? "Copied" : "Copy prompt"} side="bottom">
                            <button
                              type="button"
                              onClick={() => handleCopy(msg.id, msg.content)}
                              aria-label="Copy prompt"
                              className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
                            >
                              {copiedId === msg.id ? (
                                <Check className="h-3.5 w-3.5 text-[#10a37f]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </ActionTooltip>
                        </div>
                      </div>
                    </div>
                  )}
                </motion.div>
              );
            }

            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="group flex items-start gap-3.5"
              >
                <div
                  className={cn(
                    "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border",
                    temporaryChat
                      ? "border-[var(--temp-border)] bg-[var(--temp-surface)] text-[var(--temp-accent)]"
                      : "border-[var(--border)] bg-[var(--background)] text-[var(--foreground)]"
                  )}
                >
                  {temporaryChat ? (
                    <MessageSquareDashed className="h-3.5 w-3.5" />
                  ) : (
                    <AdlixMark className="h-4 w-4" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2.5">
                  {msg.searchError && (
                    <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-500">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>{msg.searchError} (Answer generated without live web sources.)</span>
                    </div>
                  )}

                  {msg.sources && msg.sources.length > 0 && (
                    <div
                      className={cn(
                        "rounded-xl border p-2.5",
                        temporaryChat
                          ? "border-[var(--temp-border)] bg-[var(--temp-surface)]"
                          : "border-[var(--border)] bg-[var(--surface-elevated)]/50"
                      )}
                    >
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
                    <div className="flex items-center gap-2 py-2 text-xs">
                      <TextShimmer>Thinking...</TextShimmer>
                    </div>
                  ) : null}

                  {/* Assistant Action Bar & Clean Unboxed Attribution */}
                  {!isCurrentlyStreaming && msg.content && (
                    <div className="no-print flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-0.5">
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

                        {/* Regenerate + Switch Model dropdown */}
                        <div className="relative flex items-center">
                          <button
                            type="button"
                            onClick={() => onRegenerate(msg.id)}
                            aria-label="Regenerate response"
                            title="Regenerate"
                            className="rounded-l-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRetryMenuMsgId(retryMenuMsgId === msg.id ? null : msg.id);
                            }}
                            aria-label="Try again with another model"
                            title="Try again with another model"
                            className="rounded-r-lg px-0.5 py-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                          >
                            <ChevronDown className="h-3 w-3" />
                          </button>

                          <AnimatePresence>
                            {retryMenuMsgId === msg.id && (
                              <motion.div
                                initial={{ opacity: 0, scale: 0.96, y: 4 }}
                                animate={{ opacity: 1, scale: 1, y: 0 }}
                                exit={{ opacity: 0, scale: 0.96, y: 4 }}
                                transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                                onMouseDown={(e) => e.stopPropagation()}
                                className="absolute bottom-full left-0 z-30 mb-1.5 w-56 origin-bottom-left rounded-xl border border-[var(--border)] bg-[var(--background)] p-1 shadow-xl"
                              >
                                <div className="px-2.5 py-1 text-[10px] font-medium text-[var(--muted-foreground)]">
                                  Try again with model
                                </div>
                                {models
                                  .filter((m) => isSignedIn || m.tier === "guest")
                                  .map((m) => (
                                    <button
                                      key={m.id}
                                      type="button"
                                      onClick={() => {
                                        setRetryMenuMsgId(null);
                                        onRegenerate(msg.id, m.id);
                                      }}
                                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                                    >
                                      <span className="truncate">{m.label}</span>
                                    </button>
                                  ))}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>

                        <ActionTooltip label="Open in Canvas" side="top">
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
                            className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                          >
                            <PanelRight className="h-3.5 w-3.5" />
                          </button>
                        </ActionTooltip>

                        {!temporaryChat && onBranchInNewChat && (
                          <ActionTooltip label="Branch in new chat" side="top">
                            <button
                              type="button"
                              onClick={() => onBranchInNewChat(msg.id)}
                              aria-label="Branch in new chat"
                              className="rounded-lg p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                            >
                              <Split className="h-3.5 w-3.5" />
                            </button>
                          </ActionTooltip>
                        )}

                        {branch && branch.total > 1 && (
                          <div className="ml-1 flex items-center gap-0.5 text-xs text-[var(--muted-foreground)] tabular-nums">
                            <button
                              type="button"
                              disabled={isStreaming || branch.index === 0}
                              onClick={() =>
                                onSelectBranch(msg.parentId, branch.siblingIds[branch.index - 1])
                              }
                              aria-label="Previous response branch"
                              className="rounded p-1 hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-30 transition-colors"
                            >
                              <ChevronLeft className="h-3.5 w-3.5" />
                            </button>
                            <span>
                              {branch.index + 1} / {branch.total}
                            </span>
                            <button
                              type="button"
                              disabled={isStreaming || branch.index === branch.total - 1}
                              onClick={() =>
                                onSelectBranch(msg.parentId, branch.siblingIds[branch.index + 1])
                              }
                              aria-label="Next response branch"
                              className="rounded p-1 hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-30 transition-colors"
                            >
                              <ChevronRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {msg.modelUsed && (
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)]">
                          <span>
                            {(msg.providerUsed ?? "").startsWith("byok:")
                              ? `BYOK · ${(msg.providerUsed ?? "").slice(5)}`
                              : msg.providerUsed}
                          </span>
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
              </motion.div>
            );
          })}
          <div ref={bottomRef} />
        </div>
      </div>

      <AnimatePresence>
        {showScrollBottom && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 8, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.92 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={() => bottomRef.current?.scrollIntoView({ behavior: "smooth" })}
            aria-label="Scroll to bottom"
            title="Scroll to bottom"
            className="no-print absolute bottom-4 left-1/2 z-20 -translate-x-1/2 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] shadow-lg hover:bg-[var(--surface-hover)] transition-colors"
          >
            <ArrowDown className="h-4 w-4" />
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
