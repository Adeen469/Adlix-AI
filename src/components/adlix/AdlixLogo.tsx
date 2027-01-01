import React from "react";
import { cn } from "@/lib/utils";

interface AdlixMarkProps {
  className?: string;
  monochrome?: boolean;
}

/** Exact Adlix logo: charcoal rounded square, white left stroke,
 * emerald-gradient right stroke and centre dot. */
export function AdlixMark({ className = "h-5 w-5", monochrome = false }: AdlixMarkProps) {
  return (
    <svg viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" className={cn("shrink-0", className)} role="img" aria-label="Adlix">
      <defs>
        <linearGradient id="adlix-emerald" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#34D399" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill="#1F1F1F" />
      <path d="M118 424 L238 128" fill="none" stroke="#FFFFFF" strokeWidth="72" strokeLinecap="round" />
      <path d="M238 128 Q256 84 300 104 L398 424" fill="none" stroke={monochrome ? "#FFFFFF" : "url(#adlix-emerald)"} strokeWidth="72" strokeLinecap="round" />
      <circle cx="256" cy="280" r="34" fill={monochrome ? "#FFFFFF" : "#10B981"} />
    </svg>
  );
}

export const AdlixLogo = AdlixMark;
export default AdlixMark;
