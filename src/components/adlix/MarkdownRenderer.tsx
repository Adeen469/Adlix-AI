"use client";

import React, { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import hljs from "highlight.js";
import { Check, Copy, Download, PanelRight, WrapText } from "lucide-react";
import { sanitizeHref } from "@/lib/utils";
import { platformAdapter } from "@/platform/adapter";

interface MarkdownRendererProps {
  content: string;
  onOpenInCanvas?: (opts: { title: string; docType: "code" | "markdown"; language: string; content: string }) => void;
}

function CodeBlock({
  language,
  code,
  onOpenInCanvas,
}: {
  language: string;
  code: string;
  onOpenInCanvas?: MarkdownRendererProps["onOpenInCanvas"];
}) {
  const [copied, setCopied] = useState(false);
  const [wrapLines, setWrapLines] = useState(false);

  const highlightedHtml = useMemo(() => {
    try {
      if (language && hljs.getLanguage(language)) {
        return hljs.highlight(code, { language }).value;
      }
      return hljs.highlightAuto(code).value;
    } catch {
      return code
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }
  }, [code, language]);

  const handleCopy = async () => {
    const ok = await platformAdapter.copyText(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownloadSnippet = () => {
    const ext = language || "txt";
    platformAdapter.downloadFile(`snippet.${ext}`, code, "text/plain;charset=utf-8");
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--code-bg)]">
      <div className="flex items-center justify-between gap-2 bg-[var(--code-header)] px-3.5 py-2 text-xs text-[var(--muted-foreground)]">
        <span className="font-mono lowercase">{language || "code"}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setWrapLines((v) => !v)}
            aria-pressed={wrapLines}
            title={wrapLines ? "Disable line wrapping" : "Wrap lines"}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors whitespace-nowrap"
          >
            <WrapText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{wrapLines ? "Wrapped" : "Wrap"}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadSnippet}
            aria-label="Download code snippet"
            title="Download snippet"
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          {onOpenInCanvas && (
            <button
              type="button"
              onClick={() =>
                onOpenInCanvas({
                  title: `${language || "Code"} snippet`,
                  docType: "code",
                  language: language || "typescript",
                  content: code,
                })
              }
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors whitespace-nowrap"
            >
              <PanelRight className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Canvas</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#10a37f]" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy code
              </>
            )}
          </button>
        </div>
      </div>
      <pre
        className={
          wrapLines
            ? "overflow-x-hidden whitespace-pre-wrap break-words p-3.5 text-[13px] leading-relaxed"
            : "overflow-x-auto p-3.5 text-[13px] leading-relaxed"
        }
      >
        <code
          className="font-mono"
          dangerouslySetInnerHTML={{ __html: highlightedHtml }}
        />
      </pre>
    </div>
  );
}

export function MarkdownRenderer({ content, onOpenInCanvas }: MarkdownRendererProps) {
  return (
    <div className="prose-adlix max-w-none text-[15px] leading-[1.65] text-[var(--foreground)]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => sanitizeHref(url)}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-5 mb-2.5 font-display text-xl font-semibold tracking-tight">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-4 mb-2 font-display text-lg font-semibold tracking-tight">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-3.5 mb-1.5 font-display text-base font-semibold">
              {children}
            </h3>
          ),
          p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,
          ul: ({ children }) => (
            <ul className="mb-3 list-disc space-y-1 pl-5">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-3 list-decimal space-y-1 pl-5">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          a: ({ href, children }) => (
            <a
              href={sanitizeHref(href)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#10a37f] underline decoration-[#10a37f]/40 underline-offset-2 hover:decoration-[#10a37f]"
            >
              {children}
            </a>
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-3 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)]/60 px-4 py-2.5 text-[var(--muted-foreground)]">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-lg border border-[var(--border)]">
              <table className="w-full border-collapse text-left text-sm">
                {children}
              </table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 font-medium">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-[var(--border)] px-3 py-2 tabular-nums">
              {children}
            </td>
          ),
          code: ({ className, children }) => {
            const match = /language-([\w-]+)/.exec(className || "");
            const raw = String(children).replace(/\n$/, "");
            const isBlock = Boolean(match) || raw.includes("\n");
            if (isBlock) {
              return (
                <CodeBlock
                  language={match?.[1] || ""}
                  code={raw}
                  onOpenInCanvas={onOpenInCanvas}
                />
              );
            }
            return (
              <code className="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[13px]">
                {children}
              </code>
            );
          },
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
