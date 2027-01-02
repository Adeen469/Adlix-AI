"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Eye,
  History,
  Pencil,
  Save,
  Sparkles,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { CanvasDoc } from "@/lib/store/types";
import { CANVAS_WIDTH_BOUNDS } from "@/lib/store/chatStore";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { ActionTooltip } from "@/components/ui/Tooltip";
import { platformAdapter } from "@/platform/adapter";
import { cn } from "@/lib/utils";

interface CanvasPanelProps {
  doc: CanvasDoc;
  widthPx?: number;
  onResizeWidth?: (nextWidth: number) => void;
  onUpdateDoc: (next: CanvasDoc) => void;
  onClose: () => void;
  onAskAiToRefine: (instruction: string, currentContent: string) => void;
}

export function CanvasPanel({
  doc,
  widthPx = CANVAS_WIDTH_BOUNDS.default,
  onResizeWidth,
  onUpdateDoc,
  onClose,
  onAskAiToRefine,
}: CanvasPanelProps) {
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [copied, setCopied] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onResizeWidth) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = widthPx;
    setIsDragging(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const onPointerMove = (ev: PointerEvent) => {
      const delta = startX - ev.clientX;
      onResizeWidth(startWidth + delta);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      setIsDragging(false);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  };

  const handleSaveVersion = () => {
    const nextVersion = doc.version + 1;
    onUpdateDoc({
      ...doc,
      version: nextVersion,
      updatedAt: new Date().toISOString(),
      versions: [
        ...doc.versions,
        {
          version: nextVersion,
          content: doc.content,
          updatedAt: new Date().toISOString(),
        },
      ],
    });
  };

  const handleCopy = async () => {
    const ok = await platformAdapter.copyText(doc.content);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  const handleDownload = () => {
    const ext = doc.docType === "markdown" ? "md" : doc.language || "txt";
    platformAdapter.downloadFile(`${doc.title || "canvas"}.${ext}`, doc.content);
  };

  return (
    <motion.section
      key="canvas-panel"
      aria-label="Canvas editor"
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 24 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      style={{ "--canvas-width": `${widthPx}px` } as React.CSSProperties}
      className="no-print fixed inset-0 z-30 flex h-full w-full min-w-0 shrink-0 flex-col overflow-hidden bg-[var(--background)] md:relative md:inset-auto md:z-auto md:w-[var(--canvas-width)] md:border-l md:border-t md:border-[var(--border)]"
    >
      {/* Hold & Drag Left-Edge Resize Handle */}
      {onResizeWidth && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Canvas panel"
          aria-valuemin={CANVAS_WIDTH_BOUNDS.min}
          aria-valuemax={CANVAS_WIDTH_BOUNDS.max}
          aria-valuenow={widthPx}
          tabIndex={0}
          onPointerDown={handleResizePointerDown}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              onResizeWidth(widthPx + 24);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              onResizeWidth(widthPx - 24);
            }
          }}
          title="Drag to resize Canvas"
          className="hidden md:flex absolute inset-y-0 left-0 z-20 w-2 -translate-x-1/2 cursor-col-resize items-center justify-center touch-none select-none group outline-none"
        >
          <div
            className={cn(
              "h-full w-0.5 transition-colors",
              isDragging
                ? "bg-[#10a37f]"
                : "bg-transparent group-hover:bg-[#10a37f]/65 group-focus-visible:bg-[#10a37f]"
            )}
          />
        </div>
      )}

      {/* Row 1: Title & Close */}
      <div className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-3.5 py-2">
        <input
          value={doc.title}
          onChange={(e) => onUpdateDoc({ ...doc, title: e.target.value })}
          aria-label="Canvas document title"
          className="min-w-0 flex-1 truncate rounded-md bg-transparent px-1.5 py-1 font-display text-sm font-semibold text-[var(--foreground)] outline-none focus:bg-[var(--surface-elevated)] transition-colors"
        />
        <ActionTooltip label="Close Canvas" side="bottom">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Canvas panel"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </ActionTooltip>
      </div>

      {/* Row 2: Responsive Wrapping Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--sidebar)] px-3.5 py-1.5">
        <select
          value={doc.docType}
          onChange={(e) =>
            onUpdateDoc({
              ...doc,
              docType: e.target.value as "markdown" | "code",
            })
          }
          aria-label="Canvas document type"
          className="h-8 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--foreground)] outline-none"
        >
          <option value="markdown">Markdown</option>
          <option value="code">Code</option>
        </select>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Animate UI / shadcn Sliding Segmented Edit | Preview Control */}
          <div
            role="tablist"
            aria-label="Canvas view mode"
            className="inline-flex h-8 shrink-0 items-center rounded-lg border border-[var(--border)] bg-[var(--background)] p-0.5"
          >
            {(
              [
                { id: "edit", label: "Edit", icon: Pencil },
                { id: "preview", label: "Preview", icon: Eye },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMode(opt.id)}
                  className={cn(
                    "relative inline-flex h-6.5 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors whitespace-nowrap",
                    active
                      ? "text-[var(--foreground)]"
                      : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="canvas-view-tab"
                      transition={{ type: "spring", stiffness: 520, damping: 38 }}
                      className="absolute inset-0 rounded-md bg-[var(--surface-elevated)] shadow-xs"
                    />
                  )}
                  <Icon className="relative z-10 h-3 w-3" />
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>

          <ActionTooltip label="Save version snapshot" side="bottom">
            <button
              type="button"
              onClick={handleSaveVersion}
              aria-label="Save Canvas version"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              <span className="font-mono tabular-nums">v{doc.version}</span>
            </button>
          </ActionTooltip>

          <ActionTooltip label={copied ? "Copied" : "Copy content"} side="bottom">
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy Canvas content"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#10a37f]" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </ActionTooltip>

          <ActionTooltip label="Download file" side="bottom">
            <button
              type="button"
              onClick={handleDownload}
              aria-label="Download Canvas file"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          </ActionTooltip>
        </div>
      </div>

      {/* Version Strip */}
      {doc.versions.length > 1 && (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--sidebar)] px-3.5 py-1.5 text-xs text-[var(--muted-foreground)] overflow-x-auto">
          <History className="h-3.5 w-3.5 shrink-0" />
          <span className="shrink-0">Versions:</span>
          {doc.versions.map((v) => (
            <button
              key={v.version}
              type="button"
              onClick={() => onUpdateDoc({ ...doc, content: v.content, version: v.version })}
              className="shrink-0 rounded px-2 py-0.5 font-mono text-[11px] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] tabular-nums"
            >
              v{v.version}
            </button>
          ))}
        </div>
      )}

      {/* Editor / Preview Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <AnimatePresence mode="wait" initial={false}>
          {mode === "preview" ? (
            <motion.div
              key="canvas-preview"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
            >
              {doc.docType === "code" ? (
                <MarkdownRenderer
                  content={`\`\`\`${doc.language || "typescript"}\n${doc.content}\n\`\`\``}
                />
              ) : (
                <MarkdownRenderer content={doc.content} />
              )}
            </motion.div>
          ) : (
            <motion.div
              key="canvas-edit"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              className="h-full"
            >
              <textarea
                value={doc.content}
                onChange={(e) =>
                  onUpdateDoc({
                    ...doc,
                    content: e.target.value,
                    updatedAt: new Date().toISOString(),
                  })
                }
                aria-label="Canvas editor content"
                placeholder="Write or paste markdown/code here..."
                className={
                  doc.docType === "code"
                    ? "h-full min-h-[320px] w-full resize-none bg-transparent font-mono text-[13px] leading-relaxed text-[var(--foreground)] outline-none"
                    : "h-full min-h-[320px] w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--foreground)] outline-none"
                }
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Quick Refine Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--sidebar)] px-3.5 py-2">
        <span className="text-[11px] text-[var(--muted-foreground)]">
          <span className="hidden sm:inline">Draft saved locally · Never executed automatically</span>
          <span className="sm:hidden">Saved locally</span>
        </span>
        <button
          type="button"
          onClick={() =>
            onAskAiToRefine(
              "Improve clarity, fix any issues, and return the complete updated document:",
              doc.content
            )
          }
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors whitespace-nowrap"
        >
          <Sparkles className="h-3 w-3 text-[#10a37f]" />
          Refine with Adlix
        </button>
      </div>
    </motion.section>
  );
}
