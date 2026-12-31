"use client";

import React, { useRef, useState } from "react";
import {
  Archive,
  Brain,
  Database,
  Download,
  Gauge,
  KeyRound,
  Keyboard,
  LogOut,
  Monitor,
  Moon,
  Plus,
  RotateCcw,
  Shield,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import type {
  Conversation,
  MemoryItem,
  ThemePreference,
  UserPreferences,
} from "@/lib/store/types";
import type { UsageSummary } from "@/shared/contracts";
import { platformAdapter, type ByokCredential } from "@/platform/adapter";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/utils";

interface SettingsModalProps {
  open: boolean;
  initialTab?: string;
  onClose: () => void;
  preferences: UserPreferences;
  onUpdatePreferences: (next: UserPreferences) => void;
  memories: MemoryItem[];
  onAddMemory: (content: string) => void;
  onDeleteMemory: (id: string) => void;
  archivedConversations: Conversation[];
  onUnarchiveConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onExportAllData: () => void;
  onImportAllData: (jsonText: string) => void;
  onDeleteAllChats: () => void;
  usage: UsageSummary | null;
  onRefreshUsage: () => void;
  byokCredentials: ByokCredential[];
  onSaveByok: (cred: ByokCredential, passphrase?: string) => Promise<void>;
  onRemoveByok: (provider: ByokCredential["provider"]) => void;
  onUnlockVault: (passphrase: string) => Promise<void>;
  userEmail: string | null;
  onSignOut: () => void;
}

const TABS = [
  { id: "general", label: "General", icon: Monitor },
  { id: "memory", label: "Memory", icon: Brain },
  { id: "providers", label: "Providers (BYOK)", icon: KeyRound },
  { id: "usage", label: "Usage & Quota", icon: Gauge },
  { id: "archived", label: "Archived", icon: Archive },
  { id: "data", label: "Data Controls", icon: Database },
  { id: "shortcuts", label: "Shortcuts & Privacy", icon: Keyboard },
];

export function SettingsModal({
  open,
  initialTab = "general",
  onClose,
  preferences,
  onUpdatePreferences,
  memories,
  onAddMemory,
  onDeleteMemory,
  archivedConversations,
  onUnarchiveConversation,
  onDeleteConversation,
  onExportAllData,
  onImportAllData,
  onDeleteAllChats,
  usage,
  onRefreshUsage,
  byokCredentials,
  onSaveByok,
  onRemoveByok,
  onUnlockVault,
  userEmail,
  onSignOut,
}: SettingsModalProps) {
  const [tab, setTab] = useState(initialTab);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [byokProvider, setByokProvider] = useState<ByokCredential["provider"]>("groq");
  const [byokKey, setByokKey] = useState("");
  const [byokModel, setByokModel] = useState("");
  const [byokBaseUrl, setByokBaseUrl] = useState("");
  const [vaultPass, setVaultPass] = useState("");
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open && initialTab) setTab(initialTab);
  }, [open, initialTab]);

  const handleSaveByokSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!byokKey.trim()) return;
    await onSaveByok(
      {
        provider: byokProvider,
        apiKey: byokKey.trim(),
        modelId: byokModel.trim() || undefined,
        baseUrl: byokProvider === "custom" ? byokBaseUrl.trim() || undefined : undefined,
      },
      vaultPass.trim() || undefined
    );
    setByokKey("");
  };

  return (
    <Dialog open={open} onClose={onClose} title="Settings" maxWidthClass="max-w-3xl">
      <div className="flex min-h-[460px] flex-col md:flex-row">
        {/* Left Nav */}
        <nav
          aria-label="Settings sections"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border)] bg-[var(--sidebar)] p-2.5 md:w-52 md:flex-col md:border-b-0 md:border-r"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors",
                  tab === t.id
                    ? "bg-[var(--surface-elevated)] text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm">
          {tab === "general" && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Theme</h3>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: "system", label: "System", icon: Monitor },
                      { id: "dark", label: "Dark", icon: Moon },
                      { id: "light", label: "Light", icon: Sun },
                    ] as Array<{ id: ThemePreference; label: string; icon: typeof Sun }>
                  ).map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdatePreferences({ ...preferences, theme: opt.id })}
                        className={cn(
                          "flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-colors",
                          preferences.theme === opt.id
                            ? "border-[#10a37f] bg-[#10a37f]/10 text-[#10a37f]"
                            : "border-[var(--border)] hover:bg-[var(--surface-hover)]"
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block font-display text-sm font-semibold">
                  Custom Instructions
                </label>
                <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                  Applied to every non-temporary conversation.
                </p>
                <textarea
                  rows={4}
                  value={preferences.customInstructions}
                  onChange={(e) =>
                    onUpdatePreferences({
                      ...preferences,
                      customInstructions: e.target.value,
                    })
                  }
                  placeholder="e.g., Be concise, use TypeScript examples, and explain trade-offs clearly."
                  className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs text-[var(--foreground)] outline-none focus:border-[#10a37f]"
                />
              </div>

              {userEmail && (
                <div className="flex items-center justify-between border-t border-[var(--border)] pt-4">
                  <div>
                    <div className="text-xs font-medium">Signed in as {userEmail}</div>
                    <div className="text-[11px] text-[var(--muted-foreground)]">
                      Runtime: {platformAdapter.getRuntime()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)]"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === "memory" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-semibold">Cross-Chat Memory</h3>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Remember preferences across non-temporary chats.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={preferences.memoryEnabled}
                  onClick={() =>
                    onUpdatePreferences({
                      ...preferences,
                      memoryEnabled: !preferences.memoryEnabled,
                    })
                  }
                  className={cn(
                    "h-6 w-11 rounded-full p-0.5 transition-colors",
                    preferences.memoryEnabled ? "bg-[#10a37f]" : "bg-[var(--border)]"
                  )}
                >
                  <div
                    className={cn(
                      "h-5 w-5 rounded-full bg-white transition-transform",
                      preferences.memoryEnabled ? "translate-x-5" : "translate-x-0"
                    )}
                  />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (memoryDraft.trim()) {
                    onAddMemory(memoryDraft.trim());
                    setMemoryDraft("");
                  }
                }}
                className="flex gap-2"
              >
                <input
                  value={memoryDraft}
                  onChange={(e) => setMemoryDraft(e.target.value)}
                  placeholder="Add a memory (e.g., I build apps with Next.js and Supabase)"
                  className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-xs outline-none focus:border-[#10a37f]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-xl bg-[#10a37f] px-3 py-2 text-xs font-medium text-white hover:bg-[#0e906f]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </form>

              <div className="space-y-2">
                {memories.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]/60 px-3 py-2.5 text-xs"
                  >
                    <span>{m.content}</span>
                    <button
                      type="button"
                      onClick={() => onDeleteMemory(m.id)}
                      aria-label={`Delete memory '${m.content}'`}
                      className="text-[var(--muted-foreground)] hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {memories.length === 0 && (
                  <p className="py-4 text-center text-xs text-[var(--muted-foreground)]">
                    No saved memories yet.
                  </p>
                )}
              </div>
            </div>
          )}

          {tab === "providers" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]/50 p-3 text-xs text-[var(--muted-foreground)] leading-relaxed">
                <strong className="text-[var(--foreground)]">Optional BYOK (Bring Your Own Key):</strong>{" "}
                Adlix already works free without adding keys. If you add your own Groq, OpenRouter, Gemini, or custom OpenAI-compatible key, it stays in session memory (or AES-GCM encrypted browser storage if you set a passphrase), bypasses Adlix token limits when selected, and never falls back silently to Adlix keys.
              </div>

              {platformAdapter.hasEncryptedByokVault() && (
                <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] p-2.5">
                  <input
                    type="password"
                    value={vaultPass}
                    onChange={(e) => setVaultPass(e.target.value)}
                    placeholder="Enter passphrase to unlock encrypted BYOK vault"
                    className="flex-1 bg-transparent text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => onUnlockVault(vaultPass)}
                    className="rounded-lg bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)]"
                  >
                    Unlock
                  </button>
                </div>
              )}

              <form onSubmit={handleSaveByokSubmit} className="space-y-2.5 rounded-xl border border-[var(--border)] p-3.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    value={byokProvider}
                    onChange={(e) => setByokProvider(e.target.value as ByokCredential["provider"])}
                    aria-label="BYOK Provider"
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                  >
                    <option value="groq">Groq</option>
                    <option value="openrouter">OpenRouter</option>
                    <option value="gemini">Gemini</option>
                    <option value="custom">Custom OpenAI-Compatible (HTTPS)</option>
                  </select>
                  <input
                    value={byokModel}
                    onChange={(e) => setByokModel(e.target.value)}
                    placeholder="Model ID (optional)"
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-xs outline-none"
                  />
                </div>

                {byokProvider === "custom" && (
                  <input
                    type="url"
                    value={byokBaseUrl}
                    onChange={(e) => setByokBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-xs outline-none"
                  />
                )}

                <input
                  type="password"
                  value={byokKey}
                  onChange={(e) => setByokKey(e.target.value)}
                  placeholder="Paste API key (held in memory / encrypted vault)"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-xs outline-none"
                />

                <input
                  type="password"
                  value={vaultPass}
                  onChange={(e) => setVaultPass(e.target.value)}
                  placeholder="Optional vault passphrase (leave blank for session-only memory)"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-xs outline-none"
                />

                <button
                  type="submit"
                  className="rounded-xl bg-[#10a37f] px-4 py-2 text-xs font-medium text-white hover:bg-[#0e906f]"
                >
                  Save credential
                </button>
              </form>

              {byokCredentials.length > 0 && (
                <div className="space-y-1.5">
                  {byokCredentials.map((c) => (
                    <div
                      key={c.provider}
                      className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold uppercase">{c.provider}</span>
                        {c.modelId && <span className="ml-2 font-mono text-[var(--muted-foreground)]">{c.modelId}</span>}
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveByok(c.provider)}
                        className="text-rose-500 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "usage" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold">Server-Enforced Quota</h3>
                <button
                  type="button"
                  onClick={onRefreshUsage}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs hover:bg-[var(--surface-hover)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Refresh
                </button>
              </div>

              {usage ? (
                <div className="space-y-3 rounded-xl border border-[var(--border)] p-4">
                  <div className="flex justify-between text-xs">
                    <span className="text-[var(--muted-foreground)]">Current plan</span>
                    <span className="font-semibold uppercase">{usage.plan}</span>
                  </div>
                  <div className="flex justify-between text-xs tabular-nums">
                    <span className="text-[var(--muted-foreground)]">Remaining allowance</span>
                    <span className="font-mono font-semibold">
                      {usage.quota.remaining.toLocaleString()} / {usage.quota.limit.toLocaleString()} {usage.quota.unit}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs tabular-nums">
                    <span className="text-[var(--muted-foreground)]">Resets / window ends</span>
                    <span>{new Date(usage.quota.windowEndsAt).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between text-xs tabular-nums">
                    <span className="text-[var(--muted-foreground)]">Tavily Search safety budget</span>
                    <span className="font-mono">
                      {usage.search.monthlyUsed} / {usage.search.monthlyCeiling} credits
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-[var(--muted-foreground)]">Accounting accuracy</span>
                    <span>{usage.accuracy}</span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--muted-foreground)]">Loading quota telemetry...</p>
              )}
            </div>
          )}

          {tab === "archived" && (
            <div className="space-y-2">
              {archivedConversations.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3 py-2.5 text-xs"
                >
                  <span className="truncate font-medium">{c.title}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onUnarchiveConversation(c.id)}
                      className="rounded-lg border border-[var(--border)] px-2.5 py-1 hover:bg-[var(--surface-hover)]"
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteConversation(c.id)}
                      aria-label={`Delete archived '${c.title}'`}
                      className="rounded-lg p-1 text-rose-500 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {archivedConversations.length === 0 && (
                <p className="py-8 text-center text-xs text-[var(--muted-foreground)]">
                  No archived chats.
                </p>
              )}
            </div>
          )}

          {tab === "data" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-[var(--border)] p-3.5">
                <div>
                  <div className="text-xs font-semibold">Export all data (JSON)</div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    Includes conversations, folders, memories, and preferences (never BYOK keys).
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onExportAllData}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export
                </button>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[var(--border)] p-3.5">
                <div>
                  <div className="text-xs font-semibold">Import data (JSON)</div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    Validates Adlix v1 export bundles safely.
                  </div>
                </div>
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const text = await file.text();
                    onImportAllData(text);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import
                </button>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
                <div>
                  <div className="text-xs font-semibold text-rose-500">Delete all chats</div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    Permanently removes all local and synced threads.
                  </div>
                </div>
                {confirmClearAll ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="rounded-lg px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteAllChats();
                        setConfirmClearAll(false);
                      }}
                      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
                    >
                      Confirm Delete
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-medium text-white hover:bg-rose-700"
                  >
                    Delete all
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === "shortcuts" && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Keyboard Shortcuts</h3>
                <div className="mt-2 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] text-xs">
                  {[
                    ["Search chats", "Ctrl/Cmd + K"],
                    ["New chat", "Ctrl/Cmd + Shift + O"],
                    ["Toggle sidebar", "Ctrl/Cmd + Shift + S"],
                    ["Open shortcuts", "Ctrl/Cmd + /"],
                    ["Close modal / Stop", "Escape"],
                  ].map(([label, keys]) => (
                    <div key={label} className="flex items-center justify-between px-3.5 py-2.5">
                      <span>{label}</span>
                      <kbd className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-0.5 font-mono text-[11px]">
                        {keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]/40 p-3.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--foreground)]">
                  <Shield className="h-4 w-4 text-[#10a37f]" />
                  Privacy & Free-Tier Disclosures
                </div>
                <p>
                  Server-managed AI requests route through Groq, OpenRouter, or Gemini free tiers; Google Gemini Free Tier data may be used by Google to improve its products under Google&apos;s API terms.
                </p>
                <p>
                  Enabling Search sends only your search query to Tavily Search API. Temporary Chat excludes threads from Adlix history and memory, but upstream AI providers enforce their own retention policies.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
