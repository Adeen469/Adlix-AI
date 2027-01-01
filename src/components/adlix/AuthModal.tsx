"use client";

import React, { useState } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { AlertCircle, Loader2, X } from "lucide-react";
import { AdlixMark } from "@/components/adlix/Sidebar";
import { cn } from "@/lib/utils";

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialError?: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "";

async function authPost(path: string, body: Record<string, unknown>) {
  const res = await fetch(`${API_BASE}/api/v1/auth/${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

export function AuthModal({ open, onClose, onSuccess, initialError }: AuthModalProps) {
  const [mode, setMode] = useState<"login" | "register" | "forgot">("login");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needs2fa, setNeeds2fa] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError || "");
  const [notice, setNotice] = useState("");

  const hint = identifier && !identifier.includes("@")
    ? `${identifier.trim().toLowerCase()}@gmail.com`
    : "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "register") {
        const { status, data } = await authPost("register", { email: identifier, password });
        if (status !== 200) throw new Error(data.error || "Registration failed.");
        setNotice("Activation link sent to your email. Open it in this same browser to activate your account.");
      } else if (mode === "forgot") {
        await authPost("forgot", { email: identifier });
        setNotice("If this email has an account, a reset link was sent to it.");
      } else {
        const { status, data } = await authPost("login", {
          email: identifier,
          password,
          ...(needs2fa ? { code } : {}),
        });
        if (data.needs2fa) {
          setNeeds2fa(true);
          setNotice(data.method === "totp" ? "Enter the code from your authenticator app." : "We emailed you a 6-digit code.");
          return;
        }
        if (status !== 200) throw new Error(data.error || "Login failed.");
        onSuccess();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <RadixDialog.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50" />
        <RadixDialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-white/10 bg-zinc-950 p-6 text-zinc-100 shadow-2xl">
          <div className="mb-5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AdlixMark className="h-7 w-7" />
              <RadixDialog.Title className="text-lg font-semibold">
                {mode === "register" ? "Create your Adlix account" : mode === "forgot" ? "Reset password" : "Sign in to Adlix"}
              </RadixDialog.Title>
            </div>
            <RadixDialog.Close className="rounded-full p-1 text-zinc-400 hover:text-zinc-100" aria-label="Close">
              <X className="h-5 w-5" />
            </RadixDialog.Close>
          </div>

          <form onSubmit={submit} className="space-y-3">
            <div>
              <input
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Username or email"
                autoComplete="username"
                required
                className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm outline-none focus:border-emerald-400/60"
              />
              {hint && <p className="mt-1 text-xs text-zinc-400">Will use {hint}</p>}
            </div>

            {mode !== "forgot" && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? "Password (10+ characters)" : "Password"}
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                required
                minLength={mode === "register" ? 10 : undefined}
                className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm outline-none focus:border-emerald-400/60"
              />
            )}

            {needs2fa && mode === "login" && (
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="6-digit code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-center text-lg tracking-[0.4em] outline-none focus:border-emerald-400/60"
              />
            )}

            {error && (
              <p className="flex items-start gap-2 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
              </p>
            )}
            {notice && <p className="rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">{notice}</p>}

            <button
              type="submit"
              disabled={busy}
              className={cn(
                "flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400",
                busy && "opacity-60",
              )}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === "register" ? "Register" : mode === "forgot" ? "Send reset link" : needs2fa ? "Verify code" : "Sign in"}
            </button>
          </form>

          <div className="mt-4 flex items-center justify-between text-sm text-zinc-400">
            {mode === "login" ? (
              <>
                <button onClick={() => setMode("register")} className="hover:text-zinc-100">Create account</button>
                <button onClick={() => setMode("forgot")} className="hover:text-zinc-100">Forgot password?</button>
              </>
            ) : (
              <button onClick={() => setMode("login")} className="hover:text-zinc-100">Back to sign in</button>
            )}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
