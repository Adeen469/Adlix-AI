"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  ChevronDown,
  Lock,
  MessageSquareDashed,
  PanelLeft,
  PanelRight,
  Settings,
  Share,
  SquarePen,
  Check,
  KeyRound,
} from "lucide-react";
import type { ModelCatalogItem } from "@/shared/contracts";
import type { ByokCredential } from "@/platform/adapter";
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
  canShare: boolean;
  onOpenShare: () => void;
  canvasOpen: boolean;
  onToggleCanvas: () => void;
  onOpenSettings: () => void;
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
  canShare,
  onOpenShare,
  canvasOpen,
  onToggleCanvas,
  onOpenSettings,
  onOpenAuth,
}: TopBarProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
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
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label="Open sidebar"
              title="Open sidebar (Ctrl+Shift+S)"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
            >
              <PanelLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={onNewChat}
              aria-label="New chat"
              title="New chat (Ctrl+Shift+O)"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
            >
              <SquarePen className="h-5 w-5" />
            </button>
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
            <span className="text-xs font-normal text-[var(--muted-foreground)] truncate max-w-[160px]">
              {activeLabel}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--muted-foreground)] shrink-0" />
          </button>

          {dropdownOpen && (
            <div className="absolute left-0 top-full z-40 mt-1.5 w-80 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--background)] p-1.5 shadow-2xl">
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
                    return (
                      <button
                        key={cred.provider}
                        type="button"
                        onClick={() => {
                          onSelectModel(cred.modelId || "auto", cred.provider);
                          setDropdownOpen(false);
                        }}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors",
                          isSelected
                            ? "bg-[var(--surface-elevated)]"
                            : "hover:bg-[var(--surface-hover)]"
                        )}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#10a37f]" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium uppercase text-[var(--foreground)]">
                              {cred.provider} BYOK
                            </div>
                            <div className="truncate text-[11px] text-[var(--muted-foreground)]">
                              {cred.modelId || "Provider default"} · Bypasses Adlix quota
                            </div>
                          </div>
                        </div>
                        {isSelected && <Check className="h-4 w-4 shrink-0 text-[#10a37f]" />}
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: Temporary Chat, Share, Canvas, Settings */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleTemporaryChat}
          aria-pressed={temporaryChat}
          title="Temporary chat (excluded from history and memory)"
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0",
            temporaryChat
              ? "border border-dashed border-[#10a37f] bg-[#10a37f]/10 text-[#10a37f]"
              : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          )}
        >
          <MessageSquareDashed className="h-4 w-4" />
          <span className="hidden sm:inline">Temporary</span>
        </button>

        {canShare && (
          <button
            type="button"
            onClick={onOpenShare}
            aria-label="Share chat"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors whitespace-nowrap shrink-0"
          >
            <Share className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Share</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleCanvas}
          aria-pressed={canvasOpen}
          aria-label="Toggle Canvas panel"
          title="Canvas editor"
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0",
            canvasOpen
              ? "bg-[var(--surface-elevated)] text-[var(--foreground)]"
              : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          )}
        >
          <PanelRight className="h-4 w-4" />
          <span className="hidden md:inline">Canvas</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open Settings"
          title="Settings"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors shrink-0"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
