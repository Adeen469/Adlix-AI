"use client";

import React, { useEffect, useState } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { AlertCircle, Eye, EyeOff, Loader2, X } from "lucide-react";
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
  const [mode, setModeState] = useState<"login" | "register" | "forgot">("login");
  const setMode = (m: "login" | "register" | "forgot") => {
    setModeState(m);
    if (typeof window !== "undefined") {
      window.history.replaceState({}, "", `${window.location.pathname}?${m}`);
    }
  };
  useEffect(() => {
    if (open && typeof window !== "undefined") {
      window.history.replaceState({}, "", `${window.location.pathname}?${mode}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [needs2fa, setNeeds2fa] = useState(false);
  const [mfaMethods, setMfaMethods] = useState<string[]>([]);
  const [passkeyOpts, setPasskeyOpts] = useState<any>(null);
  const [passkeyWaiting, setPasskeyWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError || "");
  const [notice, setNotice] = useState("");

  const hint = identifier && !identifier.includes("@")
    ? `${identifier.trim().toLowerCase()}@gmail.com`
    : "";


  async function verifyPasskey(opts: any) {
    const toBuf = (s: string) => {
      const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
      const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
      return Uint8Array.from(atob(b64 + pad), (c) => c.charCodeAt(0)).buffer;
    };
    const toB64 = (buf: ArrayBuffer) => {
      let s = "";
      new Uint8Array(buf).forEach((b) => (s += String.fromCharCode(b)));
      return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    };
    setPasskeyWaiting(true);
    setNotice("Waiting for your device... confirm with fingerprint, face or PIN.");
    const cred = (await navigator.credentials.get({
      publicKey: {
        ...opts,
        challenge: toBuf(opts.challenge),
        allowCredentials: (opts.allowCredentials ?? []).map((c: any) => ({
          type: "public-key", id: toBuf(c.id),
        })),
      },
    })) as PublicKeyCredential | null;
    if (!cred) throw new Error("Passkey sign-in was cancelled.");
    const assertion = cred.response as AuthenticatorAssertionResponse;
    const { status, data } = await authPost("passkey/login/verify", {
      credentialId: toB64(cred.rawId),
      authenticatorData: toB64(assertion.authenticatorData),
      clientDataJSON: toB64(assertion.clientDataJSON),
      signature: toB64(assertion.signature),
    });
    if (status !== 200) throw new Error(data.error || "Passkey sign-in failed.");
    onSuccess();
    onClose();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "register") {
        const { status, data } = await authPost("register", { email: identifier, password });
        if (status !== 200) throw new Error(data.error || "Registration failed.");
        setNotice("Activation link sent to your email.");
      } else if (mode === "forgot") {
        await authPost("forgot", { email: identifier });
        setNotice("If this email has an account, a reset link was sent to it.");
      } else {
        if (needs2fa && code) {
          const { status, data } = await authPost("mfa/verify", { code });
          if (status !== 200) throw new Error(data.error || "Code is wrong or expired.");
          onSuccess();
          onClose();
          return;
        }
        const { status, data } = await authPost("login", {
          email: identifier,
          password,
        });
        if (data.needs2fa) {
          setNeeds2fa(true);
          setMfaMethods(data.methods ?? [data.method]);
          setPasskeyOpts(data.passkey ?? null);
          setNotice(
            data.method === "passkey"
              ? "Use your passkey, or try another way below."
              : data.method === "totp"
                ? "Enter the code from your authenticator app."
                : "We emailed you a 6-digit code."
          );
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
          <style>{`input:-webkit-autofill, input:-webkit-autofill:hover, input:-webkit-autofill:focus { -webkit-text-fill-color: #f4f4f5; -webkit-box-shadow: 0 0 0 1000px #18181b inset; caret-color: #f4f4f5; transition: background-color 9999s ease-in-out 0s; }`}</style>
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
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "Password (10+ characters)" : "Password"}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  required
                  minLength={mode === "register" ? 10 : undefined}
                  className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 pr-10 text-sm outline-none focus:border-emerald-400/60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-zinc-400 hover:text-zinc-100"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            )}

            {needs2fa && mode === "login" && (
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="6-digit code"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-center text-lg tracking-[0.4em] outline-none focus:border-emerald-400/60"
              />
            )}

            {needs2fa && mode === "login" && (
              <div className="space-y-2">
                {passkeyOpts && (
                  <button
                    type="button"
                    disabled={busy || passkeyWaiting}
                    onClick={async () => {
                      setBusy(true); setError("");
                      try { await verifyPasskey(passkeyOpts); }
                      catch (err) {
                        setError(err instanceof Error ? err.message : "Passkey failed. Try another way.");
                      } finally { setBusy(false); setPasskeyWaiting(false); }
                    }}
                    className="w-full rounded-xl border border-white/15 bg-white/5 py-2.5 text-sm font-medium text-zinc-100 transition hover:bg-white/10 disabled:opacity-60"
                  >
                    {passkeyWaiting ? "Waiting for device..." : "Use passkey"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true); setError("");
                    try {
                      const { status, data } = await authPost("mfa/send-email", {});
                      if (status !== 200) throw new Error(data.error || "Could not email a code.");
                      setNotice("We emailed you a 6-digit code. Enter it above.");
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not email a code.");
                    } finally { setBusy(false); }
                  }}
                  className="w-full text-center text-xs text-zinc-400 underline-offset-2 hover:text-zinc-100 hover:underline"
                >
                  Try another way: email me a code
                </button>
              </div>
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


          {mode !== "forgot" && (
            <>
              <div className="my-4 flex items-center gap-3 text-xs text-zinc-500">
                <span className="h-px flex-1 bg-white/10" /> or <span className="h-px flex-1 bg-white/10" />
              </div>
              <a
                href={`${API_BASE}/api/v1/auth/google`}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 py-2.5 text-sm font-medium text-zinc-100 transition hover:bg-white/10"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
                  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.02c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.11A12 12 0 0 0 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.55.38-2.27V6.62H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.38l4.01-3.11Z" />
                  <path fill="#EA4335" d="M12 4.78c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.62l4.01 3.11c.95-2.84 3.6-4.95 6.72-4.95Z" />
                </svg>
                Continue with Google
              </a>
            </>
          )}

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
