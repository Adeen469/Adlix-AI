"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  FileText,
  Globe,
  MessageSquareDashed,
  Mic,
  MicOff,
  PanelRight,
  Plus,
  Square,
  SquarePen,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { LocalAttachment } from "@/lib/store/types";
import { ALLOWED_ATTACHMENT_MIMES, ADLIX_CONFIG } from "@/shared/config";
import { BorderBeamOverlay } from "@/components/ui/motion-kit";
import { cn, createClientId } from "@/lib/utils";

interface PromptComposerProps {
  value: string;
  onChange: (val: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  isStreaming: boolean;
  webSearchEnabled: boolean;
  onToggleWebSearch: () => void;
  canvasOpen: boolean;
  onToggleCanvas: () => void;
  temporaryChat?: boolean;
  onToggleTemporaryChat?: () => void;
  onNewChat?: () => void;
  embedded?: boolean;
  attachments: LocalAttachment[];
  onAddAttachments: (files: LocalAttachment[]) => void;
  onRemoveAttachment: (id: string) => void;
  isSignedIn: boolean;
  hasByok: boolean;
  onRequireSignInForAttachments: () => void;
  onNotifyError: (msg: string) => void;
}

export function PromptComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  isStreaming,
  webSearchEnabled,
  onToggleWebSearch,
  canvasOpen,
  onToggleCanvas,
  temporaryChat = false,
  onToggleTemporaryChat,
  onNewChat,
  embedded = false,
  attachments,
  onAddAttachments,
  onRemoveAttachment,
  isSignedIn,
  hasByok,
  onRequireSignInForAttachments,
  onNotifyError,
}: PromptComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [listening, setListening] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  // ChatGPT-style: typing anywhere focuses the composer (mouse stays put).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.length !== 1) return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.tagName === "SELECT" ||
          active.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      textareaRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const slashCommands = useMemo(() => {
    const all = [
      {
        cmd: "/search",
        label: webSearchEnabled ? "Disable web search" : "Enable web search",
        icon: Globe,
        action: () => onToggleWebSearch(),
      },
      {
        cmd: "/canvas",
        label: canvasOpen ? "Close Canvas panel" : "Open Canvas panel",
        icon: PanelRight,
        action: () => onToggleCanvas(),
      },
      ...(onToggleTemporaryChat
        ? [
            {
              cmd: "/temp",
              label: temporaryChat ? "Exit Temporary chat" : "Switch to Temporary chat",
              icon: MessageSquareDashed,
              action: () => onToggleTemporaryChat(),
            },
          ]
        : []),
      ...(onNewChat
        ? [
            {
              cmd: "/new",
              label: "Start a new chat",
              icon: SquarePen,
              action: () => onNewChat(),
            },
          ]
        : []),
    ];
    if (!value.startsWith("/") || value.includes(" ") || value.includes("\n")) return [];
    const q = value.toLowerCase();
    return all.filter((item) => item.cmd.startsWith(q));
  }, [value, webSearchEnabled, canvasOpen, temporaryChat, onToggleWebSearch, onToggleCanvas, onToggleTemporaryChat, onNewChat]);

  const executeSlashCommand = (idx: number) => {
    const item = slashCommands[idx];
    if (!item) return;
    onChange("");
    setSlashIndex(0);
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    item.action();
  };

  const processFiles = async (files: File[]) => {
    if (files.length === 0) return;

    if (!isSignedIn && !hasByok) {
      onRequireSignInForAttachments();
      return;
    }

    if (attachments.length + files.length > ADLIX_CONFIG.attachments.maxPerMessage) {
      onNotifyError(`Maximum ${ADLIX_CONFIG.attachments.maxPerMessage} attachments per message.`);
      return;
    }

    const added: LocalAttachment[] = [];
    for (const file of files) {
      const mime = file.type || "text/plain";
      if (!ALLOWED_ATTACHMENT_MIMES.includes(mime as (typeof ALLOWED_ATTACHMENT_MIMES)[number])) {
        onNotifyError(`Unsupported file type: ${file.name}`);
        continue;
      }

      const isImage = mime.startsWith("image/");
      const maxSize = isImage
        ? ADLIX_CONFIG.attachments.maxImageBytes
        : ADLIX_CONFIG.attachments.maxDocumentBytes;

      if (file.size === 0 || file.size > maxSize) {
        onNotifyError(
          `${file.name} exceeds the ${Math.round(maxSize / (1024 * 1024))} MB limit.`
        );
        continue;
      }

      if (isImage) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.readAsDataURL(file);
        });
        added.push({
          id: createClientId(),
          name: file.name || "pasted-image.png",
          mimeType: mime,
          sizeBytes: file.size,
          dataUrl,
        });
      } else if (mime === "application/pdf") {
        try {
          const pdfjs = await import("pdfjs-dist");
          pdfjs.GlobalWorkerOptions.workerSrc = new URL(
            "pdfjs-dist/build/pdf.worker.min.mjs",
            import.meta.url
          ).toString();
          const data = new Uint8Array(await file.arrayBuffer());
          const doc = await pdfjs.getDocument({ data }).promise;
          let text = "";
          for (let p = 1; p <= doc.numPages && text.length < 32000; p++) {
            const page = await doc.getPage(p);
            const content = await page.getTextContent();
            text +=
              content.items
                .map((item) => ("str" in item ? item.str : ""))
                .join(" ") + "\n";
          }
          if (!text.trim()) {
            onNotifyError(`${file.name}: no readable text (scanned PDF?).`);
            continue;
          }
          added.push({
            id: createClientId(),
            name: file.name || "document.pdf",
            mimeType: mime,
            sizeBytes: file.size,
            extractedText: text.slice(0, 32000),
          });
        } catch {
          onNotifyError(`Could not read ${file.name}.`);
          continue;
        }
      } else {
        const rawText = await file.text();
        added.push({
          id: createClientId(),
          name: file.name || "document.txt",
          mimeType: mime,
          sizeBytes: file.size,
          extractedText: rawText.slice(0, 32000),
        });
      }
    }

    if (added.length > 0) {
      onAddAttachments(added);
    }
  };

  const handleTextareaInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    onChange(e.target.value);
    setSlashIndex(0);
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashCommands.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashIndex((i) => (i + 1) % slashCommands.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashIndex((i) => (i - 1 + slashCommands.length) % slashCommands.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        executeSlashCommand(slashIndex);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onChange("");
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isStreaming && (value.trim() || attachments.length > 0)) {
        onSubmit();
        if (textareaRef.current) textareaRef.current.style.height = "auto";
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    await processFiles(Array.from(fileList));
    e.target.value = "";
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length > 0) {
      e.preventDefault();
      await processFiles(files);
    }
  };

  const toggleVoiceDictation = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => {
        continuous: boolean;
        interimResults: boolean;
        lang: string;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        continuous: boolean;
        interimResults: boolean;
        lang: string;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };

    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      onNotifyError("Voice dictation is not supported in this browser.");
      return;
    }

    const rec = new SpeechCtor();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = "en-US";
    rec.onresult = (ev) => {
      const last = ev.results[ev.results.length - 1];
      const transcript = last?.[0]?.transcript;
      if (transcript) {
        onChange(value ? `${value} ${transcript}` : transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const canSend = (value.trim().length > 0 || attachments.length > 0) && !isStreaming;

  return (
    <div
      className={cn(
        "no-print shrink-0",
        embedded ? "w-full" : "px-3 pb-3 pt-1 sm:px-4"
      )}
    >
      <div className={cn("relative mx-auto w-full", embedded ? "max-w-2xl" : "max-w-3xl")}>
        <AnimatePresence>
          {slashCommands.length > 0 && (
            <motion.div
              role="listbox"
              aria-label="Slash commands"
              initial={{ opacity: 0, y: 6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              className="absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--background)] p-1.5 shadow-xl"
            >
              {slashCommands.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.cmd}
                    type="button"
                    role="option"
                    aria-selected={idx === slashIndex}
                    onMouseEnter={() => setSlashIndex(idx)}
                    onClick={() => executeSlashCommand(idx)}
                    className={cn(
                      "flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition-colors",
                      idx === slashIndex
                        ? "bg-[var(--surface-elevated)] text-[var(--foreground)]"
                        : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)]"
                    )}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-3.5 w-3.5" />
                      <span className="font-mono font-semibold text-[var(--foreground)]">{item.cmd}</span>
                      <span>{item.label}</span>
                    </span>
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setIsDragging(false);
            const files = Array.from(e.dataTransfer?.files ?? []);
            await processFiles(files);
          }}
          className={cn(
            "relative rounded-[28px] border px-4 py-2.5 transition-colors",
            temporaryChat
              ? "border-[var(--temp-border)] bg-[var(--temp-surface)] shadow-md focus-within:border-[var(--temp-accent)]/70"
              : "border-[var(--border)] bg-[var(--surface-elevated)] shadow-sm focus-within:border-[var(--muted-foreground)]/50",
            isDragging && "ring-2 ring-[#10a37f]/60"
          )}
        >
          <BorderBeamOverlay
            active={isStreaming}
            color={temporaryChat ? "var(--temp-accent)" : "#10a37f"}
          />
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              <AnimatePresence initial={false}>
                {attachments.map((att) => (
                  <motion.div
                    key={att.id}
                    initial={{ opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.92 }}
                    transition={{ duration: 0.14 }}
                    className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)]"
                  >
                    {(att.mimeType || "").startsWith("image/") && att.dataUrl ? (
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        className="h-6 w-6 rounded object-cover"
                      />
                    ) : (
                      <FileText className="h-3.5 w-3.5 text-[#10a37f]" />
                    )}
                    <span className="max-w-[140px] truncate">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att.id)}
                      aria-label={`Remove ${att.name}`}
                      className="rounded p-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={handleTextareaInput}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              temporaryChat ? "Ask anything privately..." : "Ask anything (or type / for commands)"
            }
            aria-label="Message Adlix"
            className="max-h-[200px] w-full resize-none bg-transparent py-1.5 text-[15px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none"
          />

          <div className="mt-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ALLOWED_ATTACHMENT_MIMES.join(",")}
                onChange={handleFileChange}
                className="hidden"
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => {
                  if (!isSignedIn && !hasByok) {
                    onRequireSignInForAttachments();
                    return;
                  }
                  fileInputRef.current?.click();
                }}
                aria-label="Attach files or images"
                title="Attach or paste files"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
              >
                <Plus className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onToggleWebSearch}
                aria-pressed={webSearchEnabled}
                aria-label="Toggle web search"
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors whitespace-nowrap",
                  webSearchEnabled
                    ? temporaryChat
                      ? "bg-[var(--temp-accent-soft)] text-[var(--temp-accent)] ring-1 ring-[var(--temp-accent)]/40"
                      : "bg-[#10a37f]/15 text-[#10a37f] ring-1 ring-[#10a37f]/40"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                )}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Search</span>
              </button>

              <button
                type="button"
                onClick={onToggleCanvas}
                aria-pressed={canvasOpen}
                aria-label="Toggle Canvas workspace"
                className={cn(
                  "hidden sm:inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors whitespace-nowrap",
                  canvasOpen
                    ? "bg-[var(--background)] text-[var(--foreground)] ring-1 ring-[var(--border)]"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                )}
              >
                <PanelRight className="h-3.5 w-3.5" />
                <span>Canvas</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleVoiceDictation}
                aria-label={listening ? "Stop voice dictation" : "Voice dictation"}
                aria-pressed={listening}
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-full transition-colors",
                  listening
                    ? "bg-rose-500/20 text-rose-500"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                )}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>

              <AnimatePresence mode="wait" initial={false}>
                {isStreaming ? (
                  <motion.button
                    key="stop-btn"
                    type="button"
                    initial={{ opacity: 0, scale: 0.85 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.85 }}
                    transition={{ duration: 0.12 }}
                    onClick={onStop}
                    aria-label="Stop generating"
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-full hover:opacity-90 transition-opacity",
                      temporaryChat
                        ? "bg-[var(--temp-accent)] text-white dark:text-[#0b1424]"
                        : "bg-[var(--foreground)] text-[var(--background)]"
                    )}
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                  </motion.button>
                ) : (
                  <motion.button
                    key="send-btn"
                    type="button"
                    initial={{ opacity: 0, scale: 0.85 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.85 }}
                    transition={{ duration: 0.12 }}
                    disabled={!canSend}
                    onClick={() => {
                      onSubmit();
                      if (textareaRef.current) textareaRef.current.style.height = "auto";
                    }}
                    aria-label="Send message"
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-full transition-colors",
                      canSend
                        ? temporaryChat
                          ? "bg-[var(--temp-accent)] text-white dark:text-[#0b1424] hover:opacity-90"
                          : "bg-[var(--foreground)] text-[var(--background)] hover:opacity-90"
                        : "bg-[var(--muted-foreground)]/25 text-[var(--muted-foreground)] cursor-not-allowed"
                    )}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </motion.button>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {!embedded && (
          <p className="mt-2 text-center text-[11px] text-[var(--muted-foreground)]">
            {temporaryChat
              ? "Temporary chats aren't saved to history or memory. Adlix can make mistakes."
              : "Adlix can make mistakes. Check important info."}
          </p>
        )}
      </div>
    </div>
  );
}
