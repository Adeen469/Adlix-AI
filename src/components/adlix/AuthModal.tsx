"use client";

import React, { useEffect, useRef, useState } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, ArrowLeft, Loader2, X } from "lucide-react";
import { AdlixMark } from "@/components/adlix/Sidebar";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatAuthErrorMessage, validateAuthEmail } from "@/lib/supabase/sync";
import { cn } from "@/lib/utils";

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialError?: string;
}

const OTP_LENGTH = 6;
const RESEND_COOLDOWN_SECONDS = 30;

function GoogleLogo({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.02c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.11A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.55.38-2.27V6.62H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.38l4.01-3.11Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.78c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.62l4.01 3.11c.95-2.84 3.6-4.95 6.72-4.95Z"
      />
    </svg>
  );
}

export function AuthModal({ open, onClose, onSuccess, initialError }: AuthModalProps) {
  const supabase = getSupabaseBrowserClient();
  const [email, setEmail] = useState("");
  const [submittedEmail, setSubmittedEmail] = useState("");
  const [otpDigits, setOtpDigits] = useState<string[]>(Array(OTP_LENGTH).fill(""));
  const [step, setStep] = useState<"email" | "otp">("email");
  const [loadingAction, setLoadingAction] = useState<
    "google" | "send" | "verify" | "resend" | null
  >(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [error, setError] = useState("");
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);
  const emailInputRef = useRef<HTMLInputElement | null>(null);

  const isBusy = loadingAction !== null;
  const otpValue = otpDigits.join("");

  useEffect(() => {
    if (!open) {
      setStep("email");
      setOtpDigits(Array(OTP_LENGTH).fill(""));
      setError("");
      setLoadingAction(null);
      setResendCooldown(0);
      return;
    }
    if (initialError) {
      setError(initialError);
    }
  }, [open, initialError]);

  useEffect(() => {
    if (!open || resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, resendCooldown]);

  useEffect(() => {
    if (!open) return;
    if (step === "otp") {
      const t = window.setTimeout(() => otpRefs.current[0]?.focus(), 40);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => emailInputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [open, step]);

  const handleGoogleLogin = async () => {
    if (isBusy) return;
    if (!supabase) {
      setError(
        "Supabase environment variables (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY) are not configured."
      );
      return;
    }
    setError("");
    setLoadingAction("google");
    try {
      const redirectTo =
        typeof window !== "undefined" ? `${window.location.origin}/` : undefined;
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });
      if (oauthErr) throw oauthErr;
    } catch (err) {
      setError(formatAuthErrorMessage(err, "google"));
      setLoadingAction(null);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    const check = validateAuthEmail(email);
    if (!check.valid) {
      setError(check.error || "Please enter a valid email address.");
      return;
    }
    if (!supabase) {
      setError(
        "Supabase environment variables (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY) are not configured."
      );
      return;
    }
    setError("");
    setLoadingAction("send");
    try {
      const { error: otpErr } = await supabase.auth.signInWithOtp({
        email: check.normalized,
        options: { shouldCreateUser: true },
      });
      if (otpErr) throw otpErr;
      setSubmittedEmail(check.normalized);
      setOtpDigits(Array(OTP_LENGTH).fill(""));
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setStep("otp");
    } catch (err) {
      setError(formatAuthErrorMessage(err, "send_otp"));
    } finally {
      setLoadingAction(null);
    }
  };

  const handleResendOtp = async () => {
    if (isBusy || resendCooldown > 0 || !submittedEmail) return;
    if (!supabase) return;
    setError("");
    setLoadingAction("resend");
    try {
      const { error: otpErr } = await supabase.auth.signInWithOtp({
        email: submittedEmail,
        options: { shouldCreateUser: true },
      });
      if (otpErr) throw otpErr;
      setOtpDigits(Array(OTP_LENGTH).fill(""));
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      window.setTimeout(() => otpRefs.current[0]?.focus(), 20);
    } catch (err) {
      setError(formatAuthErrorMessage(err, "send_otp"));
    } finally {
      setLoadingAction(null);
    }
  };

  const submitVerifyCode = async (code: string) => {
    if (isBusy) return;
    if (!/^\d{6}$/.test(code)) {
      setError("Please enter the complete 6-digit verification code.");
      return;
    }
    if (!supabase) return;
    setError("");
    setLoadingAction("verify");
    try {
      const { data, error: verifyErr } = await supabase.auth.verifyOtp({
        email: submittedEmail,
        token: code,
        type: "email",
      });
      if (verifyErr) throw verifyErr;
      if (!data.session && !data.user) {
        throw new Error("Verification did not return an active session.");
      }
      onSuccess();
      onClose();
    } catch (err) {
      setError(formatAuthErrorMessage(err, "verify_otp"));
      setLoadingAction(null);
    }
  };

  const handleVerifyOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitVerifyCode(otpValue);
  };

  const handleOtpChange = (index: number, rawVal: string) => {
    if (isBusy) return;
    const digitsOnly = rawVal.replace(/\D/g, "");
    if (!digitsOnly) {
      setOtpDigits((prev) => {
        const next = [...prev];
        next[index] = "";
        return next;
      });
      return;
    }

    // Handle multi-digit input (autofill or paste via onChange)
    if (digitsOnly.length > 1) {
      const next = [...otpDigits];
      for (let offset = 0; offset < OTP_LENGTH - index && offset < digitsOnly.length; offset += 1) {
        next[index + offset] = digitsOnly[offset];
      }
      setOtpDigits(next);
      setError("");
      const nextFocus = Math.min(OTP_LENGTH - 1, index + digitsOnly.length);
      otpRefs.current[nextFocus]?.focus();
      return;
    }

    setOtpDigits((prev) => {
      const next = [...prev];
      next[index] = digitsOnly;
      return next;
    });
    setError("");
    if (index < OTP_LENGTH - 1) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (otpDigits[index]) {
        e.preventDefault();
        setOtpDigits((prev) => {
          const next = [...prev];
          next[index] = "";
          return next;
        });
      } else if (index > 0) {
        e.preventDefault();
        setOtpDigits((prev) => {
          const next = [...prev];
          next[index - 1] = "";
          return next;
        });
        otpRefs.current[index - 1]?.focus();
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      e.preventDefault();
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, OTP_LENGTH);
    if (!pasted) return;
    e.preventDefault();
    const next = Array(OTP_LENGTH).fill("");
    for (let i = 0; i < pasted.length; i += 1) {
      next[i] = pasted[i];
    }
    setOtpDigits(next);
    setError("");
    const focusIdx = Math.min(OTP_LENGTH - 1, pasted.length - 1);
    otpRefs.current[focusIdx]?.focus();
  };

  return (
    <RadixDialog.Root open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <AnimatePresence>
        {open && (
          <RadixDialog.Portal forceMount>
            <RadixDialog.Overlay asChild>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="fixed inset-0 z-50 bg-black/70"
              />
            </RadixDialog.Overlay>

            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
              <RadixDialog.Content asChild>
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 6 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="pointer-events-auto relative w-full max-w-[400px] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--background)] p-6 text-[var(--foreground)] shadow-2xl outline-none"
                >
                  <RadixDialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close login modal"
                      className="absolute right-3.5 top-3.5 flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] transition-colors"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </RadixDialog.Close>

                  {/* Brand Header: Adlix Logo & Name */}
                  <div className="mb-6 flex flex-col items-center text-center">
                    <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground)] shadow-xs">
                      <AdlixMark className="h-5 w-5" />
                    </div>
                    <RadixDialog.Title className="font-display text-xl font-semibold tracking-tight text-[var(--foreground)]">
                      Adlix
                    </RadixDialog.Title>
                    <RadixDialog.Description className="mt-1 text-xs text-[var(--muted-foreground)]">
                      {step === "email"
                        ? "Log in or sign up to sync chats across devices"
                        : `Enter the 6-digit code sent to ${submittedEmail}`}
                    </RadixDialog.Description>
                  </div>

                  {/* Inline Error */}
                  {error && (
                    <div
                      role="alert"
                      className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-400"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  {step === "email" ? (
                    <div className="space-y-4">
                      {/* Option 1: Continue with Google */}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleGoogleLogin}
                        className="flex h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-4 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {loadingAction === "google" ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <GoogleLogo className="h-4 w-4 shrink-0" />
                        )}
                        <span>
                          {loadingAction === "google"
                            ? "Redirecting to Google..."
                            : "Continue with Google"}
                        </span>
                      </button>

                      {/* Divider "or" */}
                      <div className="flex items-center gap-3 text-xs text-[var(--muted-foreground)]">
                        <div className="h-px flex-1 bg-[var(--border)]" />
                        <span>or</span>
                        <div className="h-px flex-1 bg-[var(--border)]" />
                      </div>

                      {/* Option 2: Email + 6-digit OTP */}
                      <form onSubmit={handleSendOtp} noValidate className="space-y-3">
                        <div>
                          <label
                            htmlFor="auth-email-input"
                            className="mb-1.5 block text-xs font-medium text-[var(--muted-foreground)]"
                          >
                            Email address
                          </label>
                          <input
                            ref={emailInputRef}
                            id="auth-email-input"
                            type="email"
                            autoComplete="email"
                            disabled={isBusy}
                            value={email}
                            onChange={(e) => {
                              setEmail(e.target.value);
                              if (error) setError("");
                            }}
                            placeholder="you@example.com"
                            className="h-11 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/60 outline-none transition-colors focus:border-[var(--foreground)]/50 disabled:opacity-60"
                          />
                        </div>

                        <button
                          type="submit"
                          disabled={isBusy}
                          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--foreground)] px-4 text-sm font-semibold text-[var(--background)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {loadingAction === "send" && (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          )}
                          <span>
                            {loadingAction === "send" ? "Sending code..." : "Send code"}
                          </span>
                        </button>
                      </form>
                    </div>
                  ) : (
                    <form onSubmit={handleVerifyOtpSubmit} noValidate className="space-y-4">
                      {/* 6 Individual OTP Boxes */}
                      <div>
                        <div
                          className="flex items-center justify-between gap-2"
                          role="group"
                          aria-label="6-digit verification code"
                        >
                          {otpDigits.map((digit, idx) => (
                            <input
                              key={idx}
                              ref={(el) => {
                                otpRefs.current[idx] = el;
                              }}
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              maxLength={idx === 0 ? OTP_LENGTH : 1}
                              autoComplete={idx === 0 ? "one-time-code" : "off"}
                              aria-label={`Verification code digit ${idx + 1}`}
                              disabled={isBusy}
                              value={digit}
                              onChange={(e) => handleOtpChange(idx, e.target.value)}
                              onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                              onPaste={handleOtpPaste}
                              className={cn(
                                "h-12 w-full rounded-xl border bg-[var(--surface-elevated)] text-center font-mono text-lg font-semibold text-[var(--foreground)] outline-none transition-colors disabled:opacity-60",
                                digit
                                  ? "border-[var(--foreground)]/50"
                                  : "border-[var(--border)] focus:border-[var(--foreground)]/50"
                              )}
                            />
                          ))}
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={isBusy || otpValue.length !== OTP_LENGTH}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--foreground)] px-4 text-sm font-semibold text-[var(--background)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {loadingAction === "verify" && (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        )}
                        <span>
                          {loadingAction === "verify" ? "Verifying..." : "Verify"}
                        </span>
                      </button>

                      {/* 30-second Resend Timer + Use a different email */}
                      <div className="flex items-center justify-between pt-1 text-xs">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setStep("email");
                            setOtpDigits(Array(OTP_LENGTH).fill(""));
                            setError("");
                          }}
                          className="inline-flex items-center gap-1.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors disabled:opacity-50"
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                          Use a different email
                        </button>

                        {resendCooldown > 0 ? (
                          <span
                            aria-live="polite"
                            className="font-mono tabular-nums text-[var(--muted-foreground)]"
                          >
                            Resend code in {resendCooldown}s
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={handleResendOtp}
                            className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)] hover:underline disabled:opacity-50"
                          >
                            {loadingAction === "resend" && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            <span>
                              {loadingAction === "resend" ? "Sending..." : "Resend code"}
                            </span>
                          </button>
                        )}
                      </div>
                    </form>
                  )}
                </motion.div>
              </RadixDialog.Content>
            </div>
          </RadixDialog.Portal>
        )}
      </AnimatePresence>
    </RadixDialog.Root>
  );
}
