"use client";

import React, { useState } from "react";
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
import type { CanvasDoc } from "@/lib/store/types";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { platformAdapter } from "@/platform/adapter";

interface CanvasPanelProps {
  doc: CanvasDoc;
  onUpdateDoc: (next: CanvasDoc) => void;
  onClose: () => void;
  onAskAiToRefine: (instruction: string, currentContent: string) => void;
}

export function CanvasPanel({
  doc,
  onUpdateDoc,
  onClose,
  onAskAiToRefine,
}: CanvasPanelProps) {
  const [mode, setMode] = useState<"edit" | "preview">(
    doc.docType === "markdown" ? "edit" : "edit"
  );
  const [copied, setCopied] = useState(false);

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
    <section
      aria-label="Canvas editor"
      className="no-print flex h-full w-full flex-col border-l border-[var(--border)] bg-[var(--background)] md:w-[46%] lg:w-[44%]"
    >
      <div className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input
            value={doc.title}
            onChange={(e) => onUpdateDoc({ ...doc, title: e.target.value })}
            aria-label="Canvas document title"
            className="min-w-0 flex-1 truncate rounded-md bg-transparent px-1.5 py-1 font-display text-sm font-semibold text-[var(--foreground)] outline-none focus:bg-[var(--surface-elevated)]"
          />
          <select
            value={doc.docType}
            onChange={(e) =>
              onUpdateDoc({
                ...doc,
                docType: e.target.value as "markdown" | "code",
              })
            }
            aria-label="Canvas document type"
            className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-xs text-[var(--foreground)]"
          >
            <option value="markdown">Markdown</option>
            <option value="code">Code</option>
          </select>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setMode(mode === "edit" ? "preview" : "edit")}
            aria-label={mode === "edit" ? "Preview document" : "Edit document"}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            {mode === "edit" ? <Eye className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
            <span>{mode === "edit" ? "Preview" : "Edit"}</span>
          </button>

          <button
            type="button"
            onClick={handleSaveVersion}
            aria-label="Save Canvas version"
            title="Save version snapshot"
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <Save className="h-3.5 w-3.5" />
            <span className="font-mono tabular-nums">v{doc.version}</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy Canvas content"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#10a37f]" /> : <Copy className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            aria-label="Download Canvas file"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Canvas panel"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Version Strip */}
      {doc.versions.length > 1 && (
        <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--sidebar)] px-3.5 py-1.5 text-xs text-[var(--muted-foreground)] overflow-x-auto">
          <History className="h-3.5 w-3.5 shrink-0" />
          <span>Versions:</span>
          {doc.versions.map((v) => (
            <button
              key={v.version}
              type="button"
              onClick={() => onUpdateDoc({ ...doc, content: v.content, version: v.version })}
              className="rounded px-2 py-0.5 font-mono text-[11px] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] tabular-nums"
            >
              v{v.version}
            </button>
          ))}
        </div>
      )}

      {/* Editor / Preview Body */}
      <div className="flex-1 overflow-y-auto p-4">
        {mode === "preview" ? (
          doc.docType === "code" ? (
            <MarkdownRenderer
              content={`\`\`\`${doc.language || "typescript"}\n${doc.content}\n\`\`\``}
            />
          ) : (
            <MarkdownRenderer content={doc.content} />
          )
        ) : (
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
                ? "h-full min-h-[420px] w-full resize-none bg-transparent font-mono text-[13px] leading-relaxed text-[var(--foreground)] outline-none"
                : "h-full min-h-[420px] w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--foreground)] outline-none"
            }
          />
        )}
      </div>

      {/* Quick Refine Bar */}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--sidebar)] px-3.5 py-2">
        <span className="text-[11px] text-[var(--muted-foreground)]">
          Draft saved locally · Never executed automatically
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onAskAiToRefine(
                "Improve clarity, fix any issues, and return the complete updated document:",
                doc.content
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] whitespace-nowrap"
          >
            <Sparkles className="h-3 w-3 text-[#10a37f]" />
            Refine with Adlix
          </button>
        </div>
      </div>
    </section>
  );
}
