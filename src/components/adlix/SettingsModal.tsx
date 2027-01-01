"use client";

import React, { useRef, useState } from "react";
import {
  Archive,
  AudioLines,
  HardDrive,
  Palette,
  Bell,
  Brain,
  Database,
  Download,
  Gauge,
  KeyRound,
  Keyboard,
  LogOut,
  Monitor,
  Moon,
  User as UserIcon,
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
import { formatQuotaDisplay, normalizeUsageSummary } from "@/lib/store/chatStore";
import type { UsageSummary } from "@/shared/contracts";
import * as RadixTabs from "@radix-ui/react-tabs";
import * as RadixSwitch from "@radix-ui/react-switch";
import { motion } from "motion/react";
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
  onOpenConversation?: (id: string) => void;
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
  onOpenAuth: () => void;
  onSignOut: () => void;
}

// Tab order and names follow ChatGPT's settings, mapped to Adlix features.
const TABS = [
  { id: "general", label: "General", icon: Monitor },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "profile", label: "Account", icon: UserIcon },
  { id: "security", label: "Security", icon: Shield },
  { id: "memory", label: "Personalization", icon: Brain },
  { id: "providers", label: "API Keys (BYOK)", icon: KeyRound },
  { id: "usage", label: "Usage", icon: Gauge },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "speech", label: "Speech", icon: AudioLines },
  { id: "archived", label: "Archived chats", icon: Archive },
  { id: "storage", label: "Storage", icon: HardDrive },
  { id: "data", label: "Data controls", icon: Database },
  { id: "shortcuts", label: "Shortcuts", icon: Keyboard },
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
  onOpenConversation,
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
  onOpenAuth,
  onSignOut,
}: SettingsModalProps) {
  const [tab, setTabState] = useState(initialTab);
  const setTab = (t: string) => {
    setTabState(t);
    if (typeof window !== "undefined") {
      window.history.replaceState({}, "", `${window.location.pathname}?settings=${t}`);
    }
  };
  const [memoryDraft, setMemoryDraft] = useState("");
  const [byokProvider, setByokProvider] = useState<ByokCredential["provider"]>("groq");
  const [byokKey, setByokKey] = useState("");
  const [byokModel, setByokModel] = useState("");
  const [byokBaseUrl, setByokBaseUrl] = useState("");
  const [vaultPass, setVaultPass] = useState("");
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [profile, setProfile] = useState<{ email: string; display_name?: string; avatar?: string | null } | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarMsg, setAvatarMsg] = useState("");
  const [twoFa, setTwoFa] = useState<{ emailOtp: boolean; totp: boolean; passkeys: number } | null>(null);
  const [totpQr, setTotpQr] = useState("");
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [securityMsg, setSecurityMsg] = useState("");
  const [securityBusy, setSecurityBusy] = useState(false);

  const [nameDraft, setNameDraft] = useState("");
  const [accountMsg, setAccountMsg] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [storage, setStorage] = useState<{ chats: number; messages: number; memories: number; folders: number; canvas: number } | null>(null);
  const [signinAlerts, setSigninAlerts] = useState<boolean | null>(null);
  const [notifMsg, setNotifMsg] = useState("");
  const [voice, setVoice] = useState<string>(() => {
    try { return window.localStorage.getItem("adlix-voice") || "troy"; } catch { return "troy"; }
  });

  const apiBase = () => process.env.NEXT_PUBLIC_API_BASE_URL || "";
  const loadTwoFa = () => {
    fetch(`${apiBase()}/api/v1/auth/2fa`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data?.ok) setTwoFa({ emailOtp: data.emailOtp, totp: data.totp, passkeys: data.passkeys ?? 0 }); })
      .catch(() => {});
  };
  React.useEffect(() => { if (open && tab === "security") loadTwoFa(); }, [open, tab]);
  React.useEffect(() => {
    if (open && tab === "notifications") {
      fetch(`${apiBase()}/api/v1/auth/me`, { credentials: "include" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => { if (data?.ok) setSigninAlerts(data.user.signin_alerts !== false); })
        .catch(() => {});
    }
  }, [open, tab]);

  const toggleSigninAlerts = async (enable: boolean) => {
    setNotifMsg("");
    try {
      const res = await fetch(`${apiBase()}/api/v1/auth/notifications`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signinAlerts: enable }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not update.");
      setSigninAlerts(data.signinAlerts);
      setNotifMsg(enable ? "Sign-in alert emails are on." : "Sign-in alert emails are off.");
    } catch (e) { setNotifMsg(e instanceof Error ? e.message : "Could not update."); }
  };

  const chooseVoice = (v: string) => {
    setVoice(v);
    try { window.localStorage.setItem("adlix-voice", v); } catch {}
  };

  React.useEffect(() => {
    if (open && tab === "storage") {
      fetch(`${apiBase()}/api/v1/auth/storage`, { credentials: "include" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => { if (data?.ok) setStorage(data); })
        .catch(() => {});
    }
  }, [open, tab]);

  const saveName = async () => {
    setAccountMsg("");
    try {
      const res = await fetch(`${apiBase()}/api/v1/auth/name`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameDraft.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save name.");
      setProfile((prev) => (prev ? { ...prev, display_name: data.displayName } : prev));
      setNameDraft("");
      setAccountMsg("Name saved.");
    } catch (e) { setAccountMsg(e instanceof Error ? e.message : "Could not save name."); }
  };

  const deleteAccount = async () => {
    setAccountMsg("");
    try {
      const res = await fetch(`${apiBase()}/api/v1/auth/delete-account`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: deleteConfirm.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not delete account.");
      onSignOut();
      onClose();
    } catch (e) { setAccountMsg(e instanceof Error ? e.message : "Could not delete account."); }
  };

  const toggleEmailOtp = async (enable: boolean) => {
    setSecurityBusy(true); setSecurityMsg("");
    try {
      const res = await fetch(`${apiBase()}/api/v1/auth/2fa/email`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enable }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not update.");
      setTwoFa((prev) => ({ emailOtp: data.emailOtp, totp: prev?.totp || false, passkeys: prev?.passkeys ?? 0 }));
      setSecurityMsg(enable ? "Email code 2FA is on." : "Email code 2FA is off.");
    } catch (e) { setSecurityMsg(e instanceof Error ? e.message : "Could not update."); }
    setSecurityBusy(false);
  };

  const startTotpSetup = async () => {
    setSecurityBusy(true); setSecurityMsg("");
    try {
      const res = await fetch(`${apiBase()}/api/v1/auth/2fa/totp/setup`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not start setup.");
      setTotpSetup({ secret: data.secret, otpauth: data.otpauth });
      try {
        const QRCode = (await import("qrcode")).default;
        setTotpQr(await QRCode.toDataURL(data.otpauth, { width: 220, margin: 1 }));
      } catch { setTotpQr(""); }
    } catch (e) { setSecurityMsg(e instanceof Error ? e.message : "Could not start setup."); }
    setSecurityBusy(false);
  };

  const confirmTotp = async () => {
    setSecurityBusy(true); setSecurityMsg("");
    try {
      const res = await fetch(`${apiBase()}/api/v1/auth/2fa/totp/confirm`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Wrong code. Check the app and enter the current 6-digit code.");
      setTwoFa((prev) => ({ emailOtp: prev?.emailOtp || false, totp: true, passkeys: prev?.passkeys ?? 0 }));
      setTotpSetup(null); setTotpCode("");
      setSecurityMsg("Authenticator app 2FA is on.");
    } catch (e) { setSecurityMsg(e instanceof Error ? e.message : "Code is wrong."); }
    setSecurityBusy(false);
  };

  const disableTotp = async () => {
    setSecurityBusy(true); setSecurityMsg("");
    try {
      const res = await fetch(`${apiBase()}/api/v1/auth/2fa/totp/disable`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totpCode.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not turn off.");
      setTwoFa((prev) => ({ emailOtp: prev?.emailOtp || false, totp: false, passkeys: prev?.passkeys ?? 0 }));
      setTotpCode("");
      setSecurityMsg("Authenticator app 2FA is off.");
    } catch (e) { setSecurityMsg(e instanceof Error ? e.message : "Could not turn off."); }
    setSecurityBusy(false);
  };

  const b64urlToBuf = (s: string) => {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
    return Uint8Array.from(atob(b64 + pad), (c) => c.charCodeAt(0)).buffer;
  };
  const bufToB64url = (buf: ArrayBuffer) => {
    let s = "";
    new Uint8Array(buf).forEach((b) => (s += String.fromCharCode(b)));
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const addPasskey = async () => {
    setSecurityBusy(true); setSecurityMsg("");
    try {
      if (!window.PublicKeyCredential) throw new Error("Passkeys are not supported in this browser.");
      const res = await fetch(`${apiBase()}/api/v1/auth/passkey/register/options`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not start passkey setup.");
      const o = data.options;
      const cred = (await navigator.credentials.create({
        publicKey: {
          ...o,
          challenge: b64urlToBuf(o.challenge),
          user: { ...o.user, id: b64urlToBuf(o.user.id) },
          excludeCredentials: (o.excludeCredentials ?? []).map((c: any) => ({
            type: "public-key", id: b64urlToBuf(c.id),
          })),
        },
      })) as PublicKeyCredential | null;
      if (!cred) throw new Error("Passkey setup was cancelled.");
      const att = cred.response as AuthenticatorAttestationResponse;
      const verify = await fetch(`${apiBase()}/api/v1/auth/passkey/register/verify`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attestationObject: bufToB64url(att.attestationObject),
          clientDataJSON: bufToB64url(att.clientDataJSON),
          transports: att.getTransports?.() ?? [],
        }),
      });
      const vdata = await verify.json().catch(() => ({}));
      if (!verify.ok) throw new Error(vdata.error || "Passkey could not be saved.");
      setTwoFa((prev) => prev ? { ...prev, passkeys: prev.passkeys + 1 } : prev);
      setSecurityMsg("Passkey added. Sign-in will now ask for fingerprint, face or PIN.");
    } catch (e) { setSecurityMsg(e instanceof Error ? e.message : "Passkey setup failed."); }
    setSecurityBusy(false);
  };
  const removePasskeys = async () => {
    setSecurityBusy(true); setSecurityMsg("");
    try {
      const res = await fetch(`${apiBase()}/api/v1/auth/passkey/delete`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: "{}",
      });
      if (!res.ok) throw new Error("Could not remove passkeys.");
      setTwoFa((prev) => prev ? { ...prev, passkeys: 0 } : prev);
      setSecurityMsg("Passkeys removed.");
    } catch (e) { setSecurityMsg(e instanceof Error ? e.message : "Could not remove."); }
    setSecurityBusy(false);
  };

  React.useEffect(() => {
    if (!open) return;
    const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "";
    fetch(`${apiBase}/api/v1/auth/me`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data?.user) setProfile(data.user); })
      .catch(() => {});
  }, [open]);

  const handleAvatarFile = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      setAvatarMsg("Photo 5 MB se badi hai. Choti photo choose karo.");
      return;
    }
    setAvatarBusy(true);
    setAvatarMsg("");
    try {
      const bitmap = await createImageBitmap(file);
      const size = 512;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas");
      const side = Math.min(bitmap.width, bitmap.height);
      ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
      const image = canvas.toDataURL("image/jpeg", 0.85);
      const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "";
      const res = await fetch(`${apiBase}/api/v1/auth/avatar`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setProfile((p) => (p ? { ...p, avatar: data.avatar || image } : p));
      setAvatarMsg("Photo update ho gayi.");
    } catch (err) {
      setAvatarMsg(err instanceof Error ? err.message : "Photo upload nahi hui.");
    } finally {
      setAvatarBusy(false);
    }
  };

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
      <RadixTabs.Root
        value={tab}
        onValueChange={setTab}
        orientation="vertical"
        className="flex h-[min(72vh,640px)] flex-col md:flex-row"
      >
        {/* Left Nav with Animate UI Sliding Tab Indicator */}
        <RadixTabs.List
          aria-label="Settings sections"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border)] bg-[var(--sidebar)] p-2.5 md:w-52 md:flex-col md:overflow-x-hidden md:overflow-y-auto md:border-b-0 md:border-r"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <RadixTabs.Trigger
                key={t.id}
                value={t.id}
                className={cn(
                  "relative flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors outline-none",
                  active
                    ? "text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                )}
              >
                {active && (
                  <motion.span
                    layoutId="settings-active-tab"
                    transition={{ type: "spring", stiffness: 520, damping: 38 }}
                    className="absolute inset-0 rounded-xl bg-[var(--surface-elevated)] shadow-xs"
                  />
                )}
                <Icon className="relative z-10 h-4 w-4 shrink-0" />
                <span className="relative z-10">{t.label}</span>
              </RadixTabs.Trigger>
            );
          })}
        </RadixTabs.List>

        {/* Content */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 text-sm">

          {tab === "profile" && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Account</h3>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Your photo and account details.
                </p>
              </div>
              {profile || userEmail ? (
                <div className="flex items-center gap-4">
                  {profile?.avatar ? (
                    <img
                      src={profile.avatar}
                      alt="Profile photo"
                      referrerPolicy="no-referrer"
                      className="h-20 w-20 shrink-0 rounded-full border border-[var(--border)] object-cover"
                    />
                  ) : (
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-[#10a37f] text-2xl font-semibold text-white">
                      {(profile?.display_name || profile?.email || userEmail || "?")[0]?.toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">
                      {profile?.display_name || profile?.email || userEmail}
                    </div>
                    <div className="truncate text-xs text-[var(--muted-foreground)]">
                      {profile?.email || userEmail}
                    </div>
                    <div className="text-xs text-[var(--muted-foreground)]">Free</div>
                    <button
                      type="button"
                      disabled={avatarBusy}
                      onClick={() => avatarInputRef.current?.click()}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)] disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {avatarBusy ? "Uploading..." : "Change photo"}
                    </button>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void handleAvatarFile(file);
                      }}
                    />
                    <div className="mt-1.5 text-[11px] text-[var(--muted-foreground)]">
                      JPG, PNG or WebP, up to 5 MB. Badi photo compress ho jayegi.
                    </div>
                    {avatarMsg && (
                      <div className="mt-1.5 text-[11px] text-[var(--muted-foreground)]">{avatarMsg}</div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-[var(--muted-foreground)]">
                  Sign in to see your profile.
                </div>
              )}
            </div>
          )}

          {tab === "profile" && (profile || userEmail) && (
            <div className="space-y-5 border-t border-[var(--border)] pt-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Details</h3>
              </div>
              <div className="divide-y divide-[var(--border)]">
                <div className="flex items-center justify-between gap-4 py-3">
                  <div>
                    <div className="text-xs font-semibold">Name</div>
                    <div className="text-[11px] text-[var(--muted-foreground)]">The name associated with your account</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      placeholder={profile?.display_name || "Your name"}
                      className="w-40 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs outline-none focus:border-[#10a37f]"
                    />
                    <button type="button" onClick={saveName} disabled={!nameDraft.trim()}
                      className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)] disabled:opacity-50">
                      Save
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <div>
                    <div className="text-xs font-semibold">Email</div>
                    <div className="text-[11px] text-[var(--muted-foreground)]">The email address linked to your account</div>
                  </div>
                  <div className="text-xs text-[var(--muted-foreground)]">{profile?.email || userEmail}</div>
                </div>
                <div className="flex items-center justify-between gap-4 py-3">
                  <div>
                    <div className="text-xs font-semibold">Plan</div>
                    <div className="text-[11px] text-[var(--muted-foreground)]">The plan for your current workspace</div>
                  </div>
                  <div className="text-xs text-[var(--muted-foreground)]">Free</div>
                </div>
              </div>
              {accountMsg && <p className="text-xs text-[var(--muted-foreground)]">{accountMsg}</p>}
              <div className="flex items-center justify-between gap-4 border-t border-[var(--border)] pt-4">
                <div>
                  <div className="text-xs font-semibold">Delete account</div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    Permanently delete your account and its data. Type DELETE to confirm.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    value={deleteConfirm}
                    onChange={(e) => setDeleteConfirm(e.target.value)}
                    placeholder="DELETE"
                    className="w-24 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs outline-none focus:border-rose-500"
                  />
                  <button type="button" onClick={deleteAccount} disabled={deleteConfirm.trim() !== "DELETE"}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50">
                    Delete
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "security" && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Security</h3>
                <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                  Extra code at sign-in, on top of your password.
                </p>
              </div>

              {!userEmail && !profile ? (
                <p className="text-xs text-[var(--muted-foreground)]">Sign in to manage 2FA.</p>
              ) : (
                <>
                  <div className="flex items-center justify-between rounded-xl border border-[var(--border)] p-3">
                    <div>
                      <div className="text-xs font-medium">Email code</div>
                      <div className="text-[11px] text-[var(--muted-foreground)]">
                        A 6-digit code is emailed to you at sign-in.
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={securityBusy || !twoFa}
                      onClick={() => toggleEmailOtp(!twoFa?.emailOtp)}
                      className={cn(
                        "rounded-xl px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50",
                        twoFa?.emailOtp
                          ? "border border-[var(--border)] hover:bg-[var(--surface-hover)]"
                          : "bg-[#10a37f] text-white hover:bg-[#0e906f]"
                      )}
                    >
                      {twoFa?.emailOtp ? "Turn off" : "Turn on"}
                    </button>
                  </div>

                  <div className="rounded-xl border border-[var(--border)] p-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-medium">Authenticator app</div>
                        <div className="text-[11px] text-[var(--muted-foreground)]">
                          Google Authenticator or any TOTP app.
                        </div>
                      </div>
                      {!twoFa?.totp && !totpSetup && (
                        <button
                          type="button"
                          disabled={securityBusy}
                          onClick={startTotpSetup}
                          className="rounded-xl bg-[#10a37f] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0e906f] disabled:opacity-50"
                        >
                          Set up
                        </button>
                      )}
                    </div>

                    {totpSetup && (
                      <div className="mt-3 space-y-2">
                        <p className="text-[11px] text-[var(--muted-foreground)]">
                          Scan this QR code with your authenticator app, then enter the 6-digit code it shows. Or add the setup key manually.
                        </p>
                        {totpQr && (
                          <img src={totpQr} alt="Authenticator QR code" className="h-44 w-44 rounded-xl bg-white p-2" />
                        )}
                        <div className="break-all rounded-xl bg-[var(--surface-elevated)] p-3 font-mono text-xs tracking-wider">
                          {totpSetup.secret}
                        </div>
                        <div className="flex gap-2">
                          <input
                            value={totpCode}
                            onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                            inputMode="numeric"
                            placeholder="6-digit code"
                            className="w-36 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs outline-none focus:border-[#10a37f]"
                          />
                          <button
                            type="button"
                            disabled={securityBusy || totpCode.length !== 6}
                            onClick={confirmTotp}
                            className="rounded-xl bg-[#10a37f] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0e906f] disabled:opacity-50"
                          >
                            Confirm
                          </button>
                        </div>
                        {securityMsg && (
                          <p className="text-xs font-medium text-rose-500">{securityMsg}</p>
                        )}
                      </div>
                    )}

                    {twoFa?.totp && (
                      <div className="mt-3 space-y-2">
                        <p className="text-[11px] text-[var(--muted-foreground)]">
                          On. Enter the current app code to turn it off.
                        </p>
                        <div className="flex gap-2">
                          <input
                            value={totpCode}
                            onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                            inputMode="numeric"
                            placeholder="6-digit code"
                            className="w-36 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs outline-none focus:border-[#10a37f]"
                          />
                          <button
                            type="button"
                            disabled={securityBusy || totpCode.length !== 6}
                            onClick={disableTotp}
                            className="rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)] disabled:opacity-50"
                          >
                            Turn off
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-[var(--border)] p-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-medium">Passkey</div>
                        <div className="text-[11px] text-[var(--muted-foreground)]">
                          Fingerprint, face or device PIN at sign-in.
                          {twoFa && twoFa.passkeys > 0 ? ` ${twoFa.passkeys} passkey${twoFa.passkeys > 1 ? "s" : ""} saved.` : ""}
                        </div>
                      </div>
                      <div className="flex gap-2">
                        {twoFa && twoFa.passkeys > 0 && (
                          <button
                            type="button"
                            disabled={securityBusy}
                            onClick={removePasskeys}
                            className="rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)] disabled:opacity-50"
                          >
                            Remove
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={securityBusy}
                          onClick={addPasskey}
                          className="rounded-xl bg-[#10a37f] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0e906f] disabled:opacity-50"
                        >
                          Add passkey
                        </button>
                      </div>
                    </div>
                  </div>

                  {securityMsg && (
                    <p className="text-xs text-[var(--muted-foreground)]">{securityMsg}</p>
                  )}
                </>
              )}
            </div>
          )}

          {tab === "appearance" && (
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

            </div>
          )}

          {tab === "general" && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Language</h3>
                <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                  Adlix replies in the language you write in.
                </p>
              </div>

              <div>
                <h3 className="font-display text-sm font-semibold">Default model</h3>
                <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                  Model used for new chats. Auto picks the fastest model for each message.
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {[
                    { id: "auto", label: "Auto" },
                    { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B" },
                    { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdatePreferences({ ...preferences, defaultModel: opt.id })}
                      className={cn(
                        "rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors",
                        preferences.defaultModel === opt.id
                          ? "border-[#10a37f] bg-[#10a37f]/10 text-[#10a37f]"
                          : "border-[var(--border)] hover:bg-[var(--surface-hover)]"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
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
              <div>
                <h3 className="font-display text-sm font-semibold">Custom instructions</h3>
                <label className="sr-only">Custom instructions</label>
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

              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-semibold">Memory</h3>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Remember preferences across non-temporary chats.
                  </p>
                </div>
                <RadixSwitch.Root
                  checked={preferences.memoryEnabled}
                  onCheckedChange={(checked) =>
                    onUpdatePreferences({
                      ...preferences,
                      memoryEnabled: checked,
                    })
                  }
                  aria-label="Toggle Cross-Chat Memory"
                  className={cn(
                    "relative flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#10a37f]",
                    preferences.memoryEnabled ? "bg-[#10a37f]" : "bg-[var(--border)]"
                  )}
                >
                  <RadixSwitch.Thumb asChild>
                    <motion.span
                      layout
                      transition={{ type: "spring", stiffness: 600, damping: 34 }}
                      className={cn(
                        "block h-5 w-5 rounded-full bg-white shadow-sm",
                        preferences.memoryEnabled ? "translate-x-5" : "translate-x-0"
                      )}
                    />
                  </RadixSwitch.Thumb>
                </RadixSwitch.Root>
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
                  placeholder="Paste API key (saved encrypted on the server)"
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
                <h3 className="font-display text-sm font-semibold">Usage</h3>
                <button
                  type="button"
                  onClick={onRefreshUsage}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs hover:bg-[var(--surface-hover)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Refresh
                </button>
              </div>

              {usage ? (() => {
                const safeUsage = normalizeUsageSummary(usage, userEmail ? "free" : "guest");
                const q = formatQuotaDisplay(safeUsage);
                const parsedWindow = Date.parse(safeUsage.quota.windowEndsAt);
                const windowLabel = Number.isNaN(parsedWindow)
                  ? "Rolling 24h"
                  : new Date(parsedWindow).toLocaleString();
                return (
                  <div className="space-y-3 rounded-xl border border-[var(--border)] p-4">
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--muted-foreground)]">Current plan</span>
                      <span className="font-semibold uppercase">{safeUsage.plan}</span>
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs tabular-nums">
                        <span className={cn(q.isLimitReached ? "font-medium text-amber-500" : "text-[var(--muted-foreground)]")}>
                          {q.isLimitReached && safeUsage.plan === "guest" ? "Guest limit reached" : "Quota used"}
                        </span>
                        <span className="font-mono font-semibold">
                          {q.shortCounterText} ({q.unitLabel})
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-elevated)]">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all",
                            q.isLimitReached ? "bg-amber-500" : "bg-[#10a37f]"
                          )}
                          style={{ width: `${Math.max(0, Math.min(100, q.usedPercent))}%` }}
                        />
                      </div>
                    </div>
                    <div className="flex justify-between text-xs tabular-nums">
                      <span className="text-[var(--muted-foreground)]">Resets / window ends</span>
                      <span>{windowLabel}</span>
                    </div>
                    <div className="flex justify-between text-xs tabular-nums">
                      <span className="text-[var(--muted-foreground)]">Tavily Search safety budget</span>
                      <span className="font-mono">
                        {safeUsage.search.monthlyUsed} / {safeUsage.search.monthlyCeiling} used
                      </span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--muted-foreground)]">Accounting accuracy</span>
                      <span>{safeUsage.accuracy}</span>
                    </div>

                    {safeUsage.plan === "guest" && q.isLimitReached && (
                      <div className="mt-2 space-y-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                        <p className="font-medium text-[var(--foreground)]">
                          Guest limit reached ({q.shortCounterText}). Sign in for 25,000 tokens per 5 hours or add your own API key (BYOK).
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenAuth();
                            }}
                            className="rounded-lg bg-[#10a37f] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0e906f]"
                          >
                            Log in free
                          </button>
                          <button
                            type="button"
                            onClick={() => setTab("providers")}
                            className="rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)]"
                          >
                            Add API key (BYOK)
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })() : (
                <p className="text-xs text-[var(--muted-foreground)]">Loading quota telemetry...</p>
              )}
            </div>
          )}

          {tab === "notifications" && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Notifications</h3>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Emails Adlix sends about your account.
                </p>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-[var(--border)] px-4 py-3">
                <div>
                  <div className="text-xs font-semibold">Sign-in alerts</div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    Email me when my account signs in, with location and device.
                  </div>
                </div>
                <RadixSwitch.Root
                  checked={signinAlerts !== false}
                  disabled={signinAlerts === null}
                  onCheckedChange={toggleSigninAlerts}
                  aria-label="Sign-in alert emails"
                  className="relative h-6 w-11 shrink-0 rounded-full bg-[var(--surface-elevated)] data-[state=checked]:bg-[#10a37f] transition-colors disabled:opacity-50"
                >
                  <RadixSwitch.Thumb className="block h-5 w-5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[22px]" />
                </RadixSwitch.Root>
              </div>
              {notifMsg && <p className="text-xs text-[var(--muted-foreground)]">{notifMsg}</p>}
            </div>
          )}

          {tab === "speech" && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Speech</h3>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Voice Adlix uses on calls.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[
                  { id: "troy", label: "Troy" },
                  { id: "austin", label: "Austin" },
                  { id: "daniel", label: "Daniel" },
                  { id: "hannah", label: "Hannah" },
                  { id: "autumn", label: "Autumn" },
                  { id: "diana", label: "Diana" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => chooseVoice(opt.id)}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors",
                      voice === opt.id
                        ? "border-[#10a37f] bg-[#10a37f]/10 text-[#10a37f]"
                        : "border-[var(--border)] hover:bg-[var(--surface-hover)]"
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === "archived" && (
            <div className="space-y-2">
              {archivedConversations.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3 py-2.5 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => onOpenConversation?.(c.id)}
                    className="min-w-0 truncate text-left font-medium hover:underline"
                    title="Open chat"
                  >
                    {c.title}
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenConversation?.(c.id)}
                      className="rounded-lg border border-[var(--border)] px-2.5 py-1 hover:bg-[var(--surface-hover)]"
                    >
                      Open
                    </button>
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

          {tab === "storage" && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-sm font-semibold">Storage</h3>
                <p className="text-xs text-[var(--muted-foreground)]">
                  What your account keeps in the cloud.
                </p>
              </div>
              {storage ? (
                <div className="divide-y divide-[var(--border)]">
                  {[
                    ["Chats", storage.chats],
                    ["Messages", storage.messages],
                    ["Memories", storage.memories],
                    ["Folders", storage.folders],
                    ["Canvas documents", storage.canvas],
                  ].map(([label, count]) => (
                    <div key={label as string} className="flex items-center justify-between py-3">
                      <div className="text-xs font-semibold">{label}</div>
                      <div className="text-xs text-[var(--muted-foreground)]">{count}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--muted-foreground)]">Sign in to see your storage.</p>
              )}
            </div>
          )}

          {tab === "data" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] p-3.5">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold">Export all data (JSON)</div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    Includes conversations, folders, memories, and preferences (never BYOK keys).
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onExportAllData}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] p-3.5">
                <div className="min-w-0 flex-1">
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
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-rose-500">Delete all chats</div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    Permanently removes all local and synced threads.
                  </div>
                </div>
                {confirmClearAll ? (
                  <div className="flex shrink-0 items-center gap-2">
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
                    className="shrink-0 rounded-xl bg-rose-600 px-3 py-2 text-xs font-medium text-white hover:bg-rose-700"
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
                <h3 className="font-display text-sm font-semibold">Keyboard shortcuts</h3>
                <div className="mt-2 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] text-xs">
                  {[
                    ["Search chats", "Ctrl/Cmd + K"],
                    ["New chat", "Ctrl/Cmd + Shift + O"],
                    ["Toggle sidebar", "Ctrl/Cmd + Shift + S"],
                    ["Toggle temporary chat", "Alt + T"],
                    ["Toggle Canvas", "Ctrl/Cmd + Shift + C"],
                    ["Open settings", "Ctrl/Cmd + ,"],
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
                  A cookie and local storage ID are used to enforce the guest message limit.
                </p>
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
      </RadixTabs.Root>
    </Dialog>
  );
}
