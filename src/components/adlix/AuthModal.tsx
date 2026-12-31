"use client";

import React, { useState } from "react";
import { KeyRound, Mail, ShieldCheck } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export function AuthModal({ open, onClose, onSuccess }: AuthModalProps) {
  const supabase = getSupabaseBrowserClient();
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"email" | "otp">("email");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError("Supabase public keys (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY) are not configured in this environment yet.");
      return;
    }
    setError("");
    setInfo("");
    setLoading(true);
    try {
      const { error: otpErr } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { shouldCreateUser: true },
      });
      if (otpErr) throw otpErr;
      setStep("otp");
      setInfo(`Enter the 6-digit code sent to ${email.trim()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send OTP code.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setError("");
    setLoading(true);
    try {
      const { error: verifyErr } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: otp.trim(),
        type: "email",
      });
      if (verifyErr) throw verifyErr;
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid or expired OTP code.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    if (!supabase) {
      setError("Supabase public keys are not configured in this environment yet.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const redirectTo =
        typeof window !== "undefined" ? `${window.location.origin}/` : undefined;
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });
      if (oauthErr) throw oauthErr;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed.");
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Sign in to Adlix"
      description="Unlock 25,000 tokens per 5h, cloud sync, larger free models, and file attachments."
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4 p-5">
        {!supabase && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs text-[var(--muted-foreground)]">
            Guest mode is active locally. Configure <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to enable 6-digit Email OTP and Google OAuth cloud sync.
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
            {error}
          </div>
        )}

        {info && (
          <div className="rounded-xl border border-[#10a37f]/30 bg-[#10a37f]/10 px-3 py-2 text-xs text-[#10a37f]">
            {info}
          </div>
        )}

        <button
          type="button"
          disabled={loading}
          onClick={handleGoogleLogin}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-2.5 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-50"
        >
          <ShieldCheck className="h-4 w-4 text-[#10a37f]" />
          Continue with Google
        </button>

        <div className="flex items-center gap-3 text-xs text-[var(--muted-foreground)]">
          <div className="h-px flex-1 bg-[var(--border)]" />
          <span>or 6-digit Email OTP</span>
          <div className="h-px flex-1 bg-[var(--border)]" />
        </div>

        {step === "email" ? (
          <form onSubmit={handleSendOtp} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted-foreground)]">
                Email address
              </label>
              <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2">
                <Mail className="h-4 w-4 text-[var(--muted-foreground)]" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full bg-transparent text-sm text-[var(--foreground)] outline-none"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading || !email.trim()}
              className="w-full rounded-xl bg-[#10a37f] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0e906f] transition-colors disabled:opacity-50"
            >
              {loading ? "Sending code..." : "Send 6-digit code"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--muted-foreground)]">
                6-digit verification code
              </label>
              <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2">
                <KeyRound className="h-4 w-4 text-[var(--muted-foreground)]" />
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                  placeholder="123456"
                  className="w-full bg-transparent font-mono text-sm tracking-widest text-[var(--foreground)] outline-none"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStep("email")}
                className="flex-1 rounded-xl border border-[var(--border)] px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)]"
              >
                Change email
              </button>
              <button
                type="submit"
                disabled={loading || otp.length !== 6}
                className="flex-1 rounded-xl bg-[#10a37f] px-3 py-2 text-sm font-medium text-white hover:bg-[#0e906f] disabled:opacity-50"
              >
                {loading ? "Verifying..." : "Verify & Sign in"}
              </button>
            </div>
          </form>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full py-1 text-center text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
        >
          Continue in Guest mode (5 messages/UTC day)
        </button>
      </div>
    </Dialog>
  );
}
