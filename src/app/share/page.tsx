"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ExternalLink, Globe } from "lucide-react";
import { fetchShareSnapshot } from "@/lib/api/client";
import { AdlixMark } from "@/components/adlix/Sidebar";
import { MarkdownRenderer } from "@/components/adlix/MarkdownRenderer";
import { sanitizeHref } from "@/lib/utils";

function ShareContent() {
  const params = useSearchParams();
  const token = params.get("token") || "";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [snapshot, setSnapshot] = useState<{
    title: string;
    createdAt: string;
    messages: Array<{
      role: "user" | "assistant";
      content: string;
      createdAt: string;
      modelUsed?: string;
      sources?: Array<{ title: string; url: string; domain: string }>;
    }>;
  } | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("adlix_preferences_v1");
      if (raw) {
        const parsed = JSON.parse(raw) as { theme?: string };
        const dark =
          parsed.theme === "dark" ||
          (parsed.theme === "system" &&
            window.matchMedia("(prefers-color-scheme: dark)").matches);
        document.documentElement.classList.toggle("dark", dark);
      }
    } catch {
      // Ignore storage failures
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setError("Missing share token.");
      setLoading(false);
      return;
    }

    fetchShareSnapshot(token)
      .then((data) => {
        setSnapshot(data);
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Share link not found or revoked.");
        setLoading(false);
      });
  }, [token]);

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <header className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
        <Link href="/" className="flex items-center gap-2 font-display text-base font-semibold">
          <AdlixMark className="h-5 w-5" />
          <span>Adlix</span>
        </Link>
        <Link
          href="/"
          className="rounded-xl bg-[#10a37f] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0e906f]"
        >
          Open Adlix
        </Link>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
        {loading && (
          <p className="text-sm text-[var(--muted-foreground)]">Loading shared snapshot...</p>
        )}

        {error && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-6 text-center">
            <h1 className="font-display text-lg font-semibold">Share unavailable</h1>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">{error}</p>
          </div>
        )}

        {snapshot && (
          <div className="space-y-6">
            <div className="border-b border-[var(--border)] pb-4">
              <h1 className="font-display text-2xl font-semibold text-balance">
                {snapshot.title}
              </h1>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                Shared via Adlix · Read-only snapshot ·{" "}
                {new Date(snapshot.createdAt).toLocaleDateString()}
              </p>
            </div>

            {snapshot.messages.map((m, idx) =>
              m.role === "user" ? (
                <div key={idx} className="flex justify-end">
                  <div className="max-w-[85%] rounded-3xl bg-[var(--user-bubble)] px-4 py-2.5 text-[15px] whitespace-pre-wrap">
                    {m.content}
                  </div>
                </div>
              ) : (
                <div key={idx} className="flex items-start gap-3.5">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border)]">
                    <AdlixMark className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    {m.sources && m.sources.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {m.sources.map((s) => (
                          <a
                            key={s.url}
                            href={sanitizeHref(s.url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2 py-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                          >
                            <Globe className="h-3 w-3 text-[#10a37f]" />
                            <span>{s.domain}</span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        ))}
                      </div>
                    )}
                    <MarkdownRenderer content={m.content} />
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default function SharePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[var(--background)] text-xs text-[var(--muted-foreground)]">
          Loading shared snapshot...
        </div>
      }
    >
      <ShareContent />
    </Suspense>
  );
}
