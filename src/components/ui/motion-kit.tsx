"use client";

import React, { useId, useRef, useState } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

/**
 * Magic UI / Motion Primitives inspired BlurFade entrance.
 * Settles within 180ms using compositor-only transform/opacity/filter.
 */
export function BlurFade({
  children,
  className,
  delay = 0,
  yOffset = 8,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  yOffset?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: yOffset, filter: "blur(4px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{
        duration: 0.18,
        delay,
        ease: [0.16, 1, 0.3, 1],
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Magic UI inspired DotPattern with a soft radial mask for empty-state spatial depth.
 */
export function DotPattern({ className }: { className?: string }) {
  const patternId = useId();
  return (
    <svg
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 h-full w-full fill-[var(--foreground)]/[0.045] dark:fill-[var(--foreground)]/[0.07]",
        "[mask-image:radial-gradient(ellipse_at_center,black_25%,transparent_72%)]",
        className
      )}
    >
      <defs>
        <pattern
          id={patternId}
          width={20}
          height={20}
          patternUnits="userSpaceOnUse"
          patternContentUnits="userSpaceOnUse"
        >
          <circle cx={1.5} cy={1.5} r={1} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" strokeWidth={0} fill={`url(#${patternId})`} />
    </svg>
  );
}

/**
 * Aceternity CardSpotlight / MagicCard inspired interactive starter button
 * with pointer-tracked soft radial illumination.
 */
export function SpotlightCard({
  children,
  onClick,
  accentColor = "rgba(16, 163, 127, 0.14)",
  className,
}: {
  children: React.ReactNode;
  onClick: () => void;
  accentColor?: string;
  className?: string;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [spot, setSpot] = useState({ x: 0, y: 0, active: false });

  const handleMouseMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    setSpot({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      active: true,
    });
  };

  return (
    <motion.button
      ref={btnRef}
      type="button"
      onClick={onClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setSpot((prev) => ({ ...prev, active: false }))}
      whileHover={{ y: -1 }}
      whileTap={{ scale: 0.99 }}
      transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        "group relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--background)] px-3.5 py-3 text-left transition-colors hover:border-[var(--muted-foreground)]/40 hover:bg-[var(--surface-elevated)]/70",
        className
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-px transition-opacity duration-200"
        style={{
          opacity: spot.active ? 1 : 0,
          background: `radial-gradient(220px circle at ${spot.x}px ${spot.y}px, ${accentColor}, transparent 75%)`,
        }}
      />
      <div className="relative z-10 flex flex-col items-start">{children}</div>
    </motion.button>
  );
}

/**
 * Motion Primitives / Magic UI inspired TextShimmer sweep.
 */
export function TextShimmer({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("adlix-text-shimmer font-medium", className)}>
      {children}
    </span>
  );
}

/**
 * Magic UI BorderBeam / Motion Primitives BorderTrail inspired subtle active rim.
 * Visible only when `active` (e.g., streaming response) to highlight active generation.
 */
export function BorderBeamOverlay({
  active,
  color = "#10a37f",
}: {
  active: boolean;
  color?: string;
}) {
  if (!active) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      style={{
        padding: "1px",
        WebkitMask:
          "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
        WebkitMaskComposite: "xor",
        maskComposite: "exclude",
      }}
    >
      <div
        className="adlix-beam-ring absolute left-1/2 top-1/2 h-[220%] w-[220%]"
        style={{
          background: `conic-gradient(from 0deg, transparent 0deg, transparent 280deg, ${color} 330deg, transparent 360deg)`,
        }}
      />
    </div>
  );
}

/**
 * Magic UI / Uiverse inspired ShimmerButton for primary auth & action CTAs.
 */
export function ShimmerButton({
  children,
  className,
  disabled,
  type = "button",
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  type?: "button" | "submit" | "reset";
  onClick?: () => void;
}) {
  return (
    <motion.button
      type={type}
      disabled={disabled}
      onClick={onClick}
      whileTap={disabled ? undefined : { scale: 0.985 }}
      transition={{ duration: 0.12 }}
      className={cn(
        "group relative inline-flex items-center justify-center overflow-hidden rounded-xl bg-[#10a37f] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#0e906f] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap",
        className
      )}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 group-hover:translate-x-full"
      />
      <span className="relative z-10 flex items-center gap-2">{children}</span>
    </motion.button>
  );
}
