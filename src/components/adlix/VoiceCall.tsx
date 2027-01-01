"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, PhoneOff } from "lucide-react";
import { AdlixMark } from "./Sidebar";

type CallState = "listening" | "thinking" | "speaking" | "muted" | "error";

interface VoiceCallProps {
  open: boolean;
  onClose: () => void;
  onSend: (text: string) => void;
  isStreaming: boolean;
  lastAssistantText: string;
}

function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " code block omitted. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function VoiceCall({ open, onClose, onSend, isStreaming, lastAssistantText }: VoiceCallProps) {
  const [state, setState] = useState<CallState>("listening");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState("");
  const recRef = useRef<{ stop: () => void } | null>(null);
  const openRef = useRef(open);
  const stateRef = useRef(state);
  const spokenForRef = useRef("");
  const sentRef = useRef(false);
  openRef.current = open;
  stateRef.current = state;

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const speak = useCallback(async (text: string) => {
    const clean = stripMarkdown(text).slice(0, 1400);
    if (!clean) {
      setState("listening");
      return;
    }
    setState("speaking");
    const done = () => {
      if (openRef.current && stateRef.current === "speaking") setState("listening");
    };
    try {
      // Human-like voice from the Adlix API (Groq Orpheus).
      const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "";
      const res = await fetch(`${apiBase}/api/v1/tts`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean }),
      });
      if (!res.ok) throw new Error("tts failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        done();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        done();
      };
      await audio.play();
    } catch {
      // Fallback: browser voice.
      if (!("speechSynthesis" in window)) {
        done();
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = "en-US";
      utter.rate = 1.02;
      const voices = window.speechSynthesis.getVoices();
      const natural =
        voices.find((v) => /natural|neural|online/i.test(v.name) && v.lang.startsWith("en")) ||
        voices.find((v) => v.lang === "en-US");
      if (natural) utter.voice = natural;
      utter.onend = done;
      utter.onerror = done;
      window.speechSynthesis.speak(utter);
    }
  }, []);

  const startListening = useCallback(() => {
    const w = window as unknown as {
      SpeechRecognition?: new () => any;
      webkitSpeechRecognition?: new () => any;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setError("Voice call needs Chrome or Edge.");
      setState("error");
      return;
    }
    try {
      recRef.current?.stop();
    } catch {}
    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = "en-US";
    rec.onresult = (ev: any) => {
      let interim = "";
      let finalText = "";
      for (let i = 0; i < ev.results.length; i++) {
        const result = ev.results[i];
        if (result.isFinal) finalText += result[0].transcript;
        else interim += result[0].transcript;
      }
      setTranscript(finalText || interim);
      if (finalText.trim() && !sentRef.current) {
        sentRef.current = true;
        setState("thinking");
        onSend(finalText.trim());
      }
    };
    rec.onerror = (ev: any) => {
      if (!openRef.current) return;
      if (ev?.error === "not-allowed" || ev?.error === "service-not-allowed") {
        setError("Microphone permission is blocked. Allow it in the browser, then reopen the call.");
        setState("error");
      }
    };
    rec.onend = () => {
      if (!openRef.current) return;
      if (stateRef.current === "listening" && !sentRef.current) {
        // Silence timeout: keep the call open and listen again.
        setTimeout(() => {
          if (openRef.current && stateRef.current === "listening") startListening();
        }, 250);
      }
    };
    recRef.current = rec;
    try {
      rec.start();
    } catch {}
  }, [onSend]);

  // Open/close lifecycle
  useEffect(() => {
    if (!open) {
      try {
        recRef.current?.stop();
      } catch {}
      audioRef.current?.pause();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      return;
    }
    sentRef.current = false;
    spokenForRef.current = lastAssistantText;
    setTranscript("");
    setError("");
    setState("listening");
    startListening();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Answer finished streaming: speak it, then listen again.
  useEffect(() => {
    if (!open || isStreaming) return;
    if (stateRef.current !== "thinking") return;
    if (!lastAssistantText || lastAssistantText === spokenForRef.current) return;
    spokenForRef.current = lastAssistantText;
    sentRef.current = false;
    speak(lastAssistantText);
  }, [open, isStreaming, lastAssistantText, speak]);

  // Back to listening after speaking
  useEffect(() => {
    if (open && state === "listening") startListening();
  }, [open, state, startListening]);

  if (!open) return null;

  const label =
    state === "listening"
      ? "Listening…"
      : state === "thinking"
        ? "Thinking…"
        : state === "speaking"
          ? "Speaking…"
          : state === "muted"
            ? "Muted"
            : "Call problem";

  return (
    <div
      role="dialog"
      aria-label="Voice call with Adlix"
      className="fixed inset-0 z-[90] flex flex-col items-center justify-between bg-[#0b0f0e] px-6 py-14 text-white"
    >
      <div className="text-center">
        <div className="text-sm font-medium text-white/60">Adlix voice call</div>
        <div className="mt-1 text-lg font-semibold">{label}</div>
      </div>

      <div className="flex flex-col items-center">
        <div
          className={
            "h-36 w-36 overflow-hidden rounded-full ring-4 transition-all " +
            (state === "listening"
              ? "ring-[#10a37f]/70 animate-pulse"
              : state === "speaking"
                ? "ring-[#10a37f]"
                : "ring-white/15")
          }
        >
          <AdlixMark className="h-full w-full" />
        </div>
        <p className="mt-8 min-h-12 max-w-md text-center text-sm leading-relaxed text-white/70">
          {error || transcript || "Say something, Adlix will answer out loud."}
        </p>
      </div>

      <div className="flex items-center gap-5">
        <button
          type="button"
          aria-label={state === "muted" ? "Unmute" : "Mute"}
          onClick={() => {
            if (state === "muted") {
              sentRef.current = false;
              setState("listening");
            } else {
              try {
                recRef.current?.stop();
              } catch {}
              audioRef.current?.pause();
              if ("speechSynthesis" in window) window.speechSynthesis.cancel();
              setState("muted");
            }
          }}
          className="flex h-14 w-14 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors"
        >
          {state === "muted" ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
        </button>
        <button
          type="button"
          aria-label="End call"
          onClick={onClose}
          className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-600 hover:bg-rose-500 transition-colors"
        >
          <PhoneOff className="h-7 w-7" />
        </button>
      </div>
    </div>
  );
}
