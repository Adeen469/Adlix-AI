"use client";
import { useState } from "react";
import { AdlixMark } from "@/components/adlix/AdlixLogo";
import { Eye, EyeOff } from "lucide-react";

export default function ResetPage() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  async function submit() {
    setError("");
    if (password.length < 10) return setError("Password must be at least 10 characters.");
    if (password !== confirm) return setError("Both passwords do not match.");
    const token = new URLSearchParams(window.location.search).get("token") || "";
    if (!token) return setError("This reset link is invalid. Request a new one from the sign-in screen.");
    setBusy(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || ""}/api/v1/auth/reset`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDone(true);
        setTimeout(() => (window.location.href = "/?login"), 1500);
      } else {
        setError(data.error || "Password reset failed. Request a new link and try again.");
      }
    } catch {
      setError("Password reset failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 text-zinc-100">
      <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
        <div className="mb-4 flex justify-center">
          <AdlixMark className="h-12 w-12" />
        </div>
        <h1 className="mb-1 text-center text-lg font-semibold">Reset your password</h1>
        {done ? (
          <p className="text-center text-sm text-zinc-300">Password changed. Taking you to sign in...</p>
        ) : (
          <>
            <p className="mb-4 text-center text-sm text-zinc-400">Choose a new password for your Adlix account.</p>
            <label className="mb-1 block text-sm">New password</label>
            <input
              type={show ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mb-3 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-emerald-500"
              autoComplete="new-password"
            />
            <label className="mb-1 block text-sm">Confirm password</label>
            <input
              type={show ? "text" : "password"}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              className="mb-3 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm outline-none focus:border-emerald-500"
              autoComplete="new-password"
            />
            <button type="button" onClick={() => setShow((v) => !v)} className="mb-3 flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100">
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              {show ? "Hide password" : "Show password"}
            </button>
            {error && <p className="mb-3 text-sm text-red-400">{error}</p>}
            <button
              onClick={submit}
              disabled={busy}
              className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
            >
              {busy ? "Saving..." : "Set new password"}
            </button>
          </>
        )}
      </div>
    </main>
  );
}
