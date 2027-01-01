"use client";

import { useEffect, useState } from "react";
import { AdlixLogo } from "./AdlixLogo";

const SPLASH_KEY = "adlix-splash-seen";

const splashStyles = `
@keyframes adlix-splash-zoom {
  0% { transform: scale(0.6); opacity: 0; }
  100% { transform: scale(1); opacity: 1; }
}
@keyframes adlix-splash-dot {
  0% { transform: translate(-50%, -50%) scale(0); opacity: 1; }
  100% { transform: translate(-50%, -50%) scale(60); opacity: 0; }
}
@keyframes adlix-splash-reverse {
  0% { transform: scale(1); opacity: 1; }
  100% { transform: scale(0.6); opacity: 0; }
}
`;

export function SplashScreen() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      if (window.sessionStorage.getItem(SPLASH_KEY)) return;
      window.sessionStorage.setItem(SPLASH_KEY, "1");
    } catch {
      return;
    }
    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), 1800);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div aria-hidden="true" style={{ position: "fixed", inset: 0, zIndex: 9999, background: "#111111", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", pointerEvents: "none" }}>
      <style>{splashStyles}</style>
      <div style={{ animation: "adlix-splash-zoom 1.1s ease-out forwards" }}>
        <AdlixLogo className="h-32 w-32" />
      </div>
      <div style={{ position: "absolute", left: "50%", top: "50%", width: 24, height: 24, borderRadius: "50%", background: "#10B981", transform: "translate(-50%, -50%) scale(0)", animation: "adlix-splash-dot 0.7s ease-in 1.1s forwards" }} />
    </div>
  );
}

export function ReverseSplash() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onExit = () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      setVisible(true);
    };
    window.addEventListener("beforeunload", onExit);
    window.addEventListener("pagehide", onExit);
    return () => {
      window.removeEventListener("beforeunload", onExit);
      window.removeEventListener("pagehide", onExit);
    };
  }, []);

  if (!visible) return null;

  return (
    <div aria-hidden="true" style={{ position: "fixed", inset: 0, zIndex: 9999, background: "#111111", display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
      <style>{splashStyles}</style>
      <div style={{ animation: "adlix-splash-reverse 0.9s ease-in forwards" }}>
        <AdlixLogo className="h-32 w-32" />
      </div>
    </div>
  );
}

export default SplashScreen;
