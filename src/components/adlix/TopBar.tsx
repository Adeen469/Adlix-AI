"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  ChevronDown,
  ChevronRight,
  Lock,
  MessageSquareDashed,
  PanelLeft,
  Phone,
  ArchiveRestore,
  PanelRight,
  Share,
  SquarePen,
  Check,
  KeyRound,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ModelCatalogItem } from "@/shared/contracts";
import type { ByokCredential } from "@/platform/adapter";
import { ActionTooltip } from "@/components/ui/Tooltip";
import { cn } from "@/lib/utils";

interface TopBarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onNewChat: () => void;
  models: ModelCatalogItem[];
  selectedModelId: string;
  onSelectModel: (modelId: string, byokProvider?: ByokCredential["provider"]) => void;
  selectedByokProvider: ByokCredential["provider"] | null;
  byokCredentials: ByokCredential[];
  isSignedIn: boolean;
  temporaryChat: boolean;
  onToggleTemporaryChat: () => void;
  onStartVoiceCall?: () => void;
  activeChatArchived?: boolean;
  onUnarchiveActiveChat?: () => void;
  canShare: boolean;
  onOpenShare: () => void;
  canvasOpen: boolean;
  onToggleCanvas: () => void;
  onOpenAuth: () => void;
}

export function TopBar({
  sidebarOpen,
  onToggleSidebar,
  onNewChat,
  models,
  selectedModelId,
  onSelectModel,
  selectedByokProvider,
  byokCredentials,
  isSignedIn,
  temporaryChat,
  onToggleTemporaryChat,
  onStartVoiceCall,
  activeChatArchived,
  onUnarchiveActiveChat,
  canShare,
  onOpenShare,
  canvasOpen,
  onToggleCanvas,
  onOpenAuth,
}: TopBarProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [byokOpenProvider, setByokOpenProvider] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [dropdownOpen]);

  const activeModel = models.find((m) => m.id === selectedModelId);
  const activeLabel = selectedByokProvider
    ? `${selectedByokProvider.toUpperCase()} BYOK`
    : activeModel?.label || "Adlix Auto";

  return (
    <header className="no-print flex h-13 shrink-0 items-center justify-between gap-4 border-b border-transparent px-3 md:px-4">
      {/* Left: Sidebar toggle + New chat (when collapsed) + Model picker */}
      <div className="flex min-w-0 items-center gap-1.5">
        {!sidebarOpen && (
          <>
            <ActionTooltip label="Open sidebar" shortcut="Ctrl+Shift+S">
              <button
                type="button"
                onClick={onToggleSidebar}
                aria-label="Open sidebar"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
              >
                <PanelLeft className="h-5 w-5" />
              </button>
            </ActionTooltip>
            <ActionTooltip label="New chat" shortcut="Ctrl+Shift+O">
              <button
                type="button"
                onClick={onNewChat}
                aria-label="New chat"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
              >
                <SquarePen className="h-5 w-5" />
              </button>
            </ActionTooltip>
          </>
        )}

        {/* ChatGPT-style Model Selector */}
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setDropdownOpen((v) => !v)}
            aria-expanded={dropdownOpen}
            aria-label="Select AI model"
            className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors whitespace-nowrap"
          >
            <span className="font-display text-[15px] tracking-tight">Adlix</span>
            <span className="text-xs font-normal text-[var(--muted-foreground)] truncate max-w-[92px] sm:max-w-[160px]">
              {activeLabel}
            </span>
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 text-[var(--muted-foreground)] shrink-0 transition-transform duration-150",
                dropdownOpen && "rotate-180"
              )}
            />
          </button>

          <AnimatePresence>
            {dropdownOpen && (
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: -4 }}
                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="absolute left-0 top-full z-40 mt-1.5 w-[min(20rem,calc(100vw-1.5rem))] origin-top-left overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--background)] p-1.5 shadow-2xl"
              >
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--muted-foreground)]">
                Free Tier Models
              </div>
              <div className="max-h-72 space-y-0.5 overflow-y-auto">
                {models.map((m) => {
                  const locked = !isSignedIn && m.tier === "free";
                  const isSelected = !selectedByokProvider && selectedModelId === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        if (locked) {
                          setDropdownOpen(false);
                          onOpenAuth();
                          return;
                        }
                        onSelectModel(m.id);
                        setDropdownOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors",
                        isSelected
                          ? "bg-[var(--surface-elevated)]"
                          : "hover:bg-[var(--surface-hover)]"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
                          <span className="truncate">{m.label}</span>
                          {locked && <Lock className="h-3 w-3 shrink-0 text-[var(--muted-foreground)]" />}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--muted-foreground)]">
                          {locked ? "Sign in free to unlock" : m.description}
                        </p>
                      </div>
                      {isSelected && <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#10a37f]" />}
                    </button>
                  );
                })}
              </div>

              {byokCredentials.length > 0 && (
                <>
                  <div className="my-1 border-t border-[var(--border)]" />
                  <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)]">
                    Your BYOK Credentials
                  </div>
                  {byokCredentials.map((cred) => {
                    const isSelected = selectedByokProvider === cred.provider;
                    const expanded = byokOpenProvider === cred.provider;
                    const BYOK_MODELS: Record<string, Array<{ id: string; label: string }>> = {
                      groq: [
                        { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B (Groq)" },
                        { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B (Groq)" },
                        { id: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B (Groq)" },
                      ],
                      openrouter: [
                        { id: "openrouter/free", label: "OpenRouter Free Router" },
                      ],
                      gemini: [
                        { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite" },
                        { id: "gemini-helium", label: "Gemini Helium" },
                        { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
                      ],
                      custom: [],
                    };
                    const providerModels = BYOK_MODELS[cred.provider] ?? [];
                    const modelOptions = [
                      { id: "auto", label: "Auto (provider default)" },
                      ...providerModels,
                      ...(cred.modelId &&
                      !providerModels.some((m) => m.id === cred.modelId)
                        ? [{ id: cred.modelId, label: cred.modelId }]
                        : []),
                    ];
                    return (
                      <div key={cred.provider}>
                        <div
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors",
                            isSelected
                              ? "bg-[var(--surface-elevated)]"
                              : "hover:bg-[var(--surface-hover)]"
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectModel(cred.modelId || "auto", cred.provider);
                              setDropdownOpen(false);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#10a37f]" />
                            <div className="min-w-0">
                              <div className="text-xs font-medium uppercase text-[var(--foreground)]">
                                {cred.provider} BYOK
                              </div>
                              <div className="truncate text-[11px] text-[var(--muted-foreground)]">
                                {isSelected && selectedModelId !== "auto"
                                  ? selectedModelId
                                  : cred.modelId || "Provider default"}{" "}
                                · Bypasses Adlix quota
                              </div>
                            </div>
                          </button>
                          {isSelected && (
                            <Check className="h-4 w-4 shrink-0 text-[#10a37f]" />
                          )}
                          <button
                            type="button"
                            aria-label={`Choose ${cred.provider} model`}
                            aria-expanded={expanded}
                            onClick={() =>
                              setByokOpenProvider(expanded ? null : cred.provider)
                            }
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                          >
                            <ChevronRight
                              className={cn(
                                "h-4 w-4 transition-transform duration-150",
                                expanded && "rotate-90"
                              )}
                            />
                          </button>
                        </div>
                        {expanded && (
                          <div className="ml-6 space-y-0.5 border-l border-[var(--border)] pl-2">
                            {modelOptions.map((opt) => {
                              const optSelected =
                                isSelected && selectedModelId === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => {
                                    onSelectModel(opt.id, cred.provider);
                                    setDropdownOpen(false);
                                  }}
                                  className={cn(
                                    "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
                                    optSelected
                                      ? "bg-[var(--surface-elevated)] text-[var(--foreground)]"
                                      : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                                  )}
                                >
                                  <span className="min-w-0 truncate">{opt.label}</span>
                                  {optSelected && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-[#10a37f]" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Right: Icon-only Temporary Chat, Share (when active), Canvas */}
      <div className="flex shrink-0 items-center gap-1">
        {activeChatArchived && onUnarchiveActiveChat && (
          <ActionTooltip label="Unarchive chat">
            <button
              type="button"
              onClick={onUnarchiveActiveChat}
              aria-label="Unarchive chat"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors shrink-0"
            >
              <ArchiveRestore className="h-4 w-4" />
            </button>
          </ActionTooltip>
        )}
        {onStartVoiceCall && (
          <ActionTooltip label="Voice call">
            <button
              type="button"
              onClick={onStartVoiceCall}
              aria-label="Start voice call"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors shrink-0"
            >
              <Phone className="h-4 w-4" />
            </button>
          </ActionTooltip>
        )}

        <ActionTooltip label="Temporary chat" shortcut="Alt+T">
          <button
            type="button"
            onClick={onToggleTemporaryChat}
            aria-pressed={temporaryChat}
            aria-label="Temporary chat"
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-lg transition-colors shrink-0",
              temporaryChat
                ? "border border-dashed border-[var(--temp-accent)] bg-[var(--temp-accent-soft)] text-[var(--temp-accent)]"
                : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            )}
          >
            <MessageSquareDashed className="h-4 w-4" />
          </button>
        </ActionTooltip>

        {canShare && (
          <ActionTooltip label="Share chat">
            <button
              type="button"
              onClick={onOpenShare}
              aria-label="Share chat"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors shrink-0"
            >
              <Share className="h-4 w-4" />
            </button>
          </ActionTooltip>
        )}

        <ActionTooltip label="Canvas editor" shortcut="Ctrl+Shift+C">
          <button
            type="button"
            onClick={onToggleCanvas}
            aria-pressed={canvasOpen}
            aria-label="Toggle Canvas panel"
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-lg transition-colors shrink-0",
              canvasOpen
                ? "bg-[var(--surface-elevated)] text-[var(--foreground)]"
                : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            )}
          >
            <PanelRight className="h-4 w-4" />
          </button>
        </ActionTooltip>
      </div>
    </header>
  );
}
