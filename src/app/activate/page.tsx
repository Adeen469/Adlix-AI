"use client";
import { useEffect, useState } from "react";

export default function ActivatePage() {
  const [message, setMessage] = useState("Activating your account...");
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token") || "";
    fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || ""}/api/v1/auth/activate`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        if (res.ok) {
          setMessage("Account activated. Taking you to Adlix...");
          setTimeout(() => (window.location.href = "/"), 1200);
        } else {
          const data = await res.json().catch(() => ({}));
          setMessage(data.error || "Activation failed.");
        }
      })
      .catch(() => setMessage("Activation failed. Check your connection and try again."));
  }, []);
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 text-zinc-100">
      <p className="max-w-sm text-center text-base">{message}</p>
    </main>
  );
}
