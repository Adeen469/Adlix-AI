"use client";

import React, { useRef, useState } from "react";
import {
  ArrowUp,
  FileText,
  Globe,
  Mic,
  MicOff,
  PanelRight,
  Plus,
  Square,
  X,
} from "lucide-react";
import type { LocalAttachment } from "@/lib/store/types";
import { ALLOWED_ATTACHMENT_MIMES, ADLIX_CONFIG } from "@/shared/config";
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
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  const handleTextareaInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    onChange(e.target.value);
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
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

    if (!isSignedIn && !hasByok) {
      e.target.value = "";
      onRequireSignInForAttachments();
      return;
    }

    if (attachments.length + fileList.length > ADLIX_CONFIG.attachments.maxPerMessage) {
      onNotifyError(`Maximum ${ADLIX_CONFIG.attachments.maxPerMessage} attachments per message.`);
      e.target.value = "";
      return;
    }

    const added: LocalAttachment[] = [];
    for (const file of Array.from(fileList)) {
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
          name: file.name,
          mimeType: mime,
          sizeBytes: file.size,
          dataUrl,
        });
      } else {
        const rawText = await file.text();
        added.push({
          id: createClientId(),
          name: file.name,
          mimeType: mime,
          sizeBytes: file.size,
          extractedText: rawText.slice(0, 32000),
        });
      }
    }

    if (added.length > 0) {
      onAddAttachments(added);
    }
    e.target.value = "";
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
    <div className="no-print shrink-0 px-3 pb-3 pt-1 sm:px-4">
      <div className="mx-auto w-full max-w-3xl">
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5 shadow-sm transition-colors focus-within:border-[var(--muted-foreground)]/50">
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs text-[var(--foreground)]"
                >
                  {att.mimeType.startsWith("image/") && att.dataUrl ? (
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
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={handleTextareaInput}
            onKeyDown={handleKeyDown}
            placeholder="Ask anything"
            aria-label="Message Adlix"
            className="max-h-[200px] w-full resize-none bg-transparent py-1 text-[15px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none"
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
                title="Attach files or images"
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
                    ? "bg-[#10a37f]/15 text-[#10a37f] ring-1 ring-[#10a37f]/40"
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

              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generating"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--foreground)] text-[var(--background)] hover:opacity-90 transition-opacity"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canSend}
                  onClick={() => {
                    onSubmit();
                    if (textareaRef.current) textareaRef.current.style.height = "auto";
                  }}
                  aria-label="Send message"
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-full transition-colors",
                    canSend
                      ? "bg-[var(--foreground)] text-[var(--background)] hover:opacity-90"
                      : "bg-[var(--muted-foreground)]/25 text-[var(--muted-foreground)] cursor-not-allowed"
                  )}
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        <p className="mt-2 text-center text-[11px] text-[var(--muted-foreground)]">
          Adlix can make mistakes. Check important info.
        </p>
      </div>
    </div>
  );
}
