import React from "react";
import { cn } from "@/lib/utils";

interface AdlixMarkProps {
  className?: string;
  monochrome?: boolean;
}

/** Exact Adlix logo: charcoal rounded square, white left stroke,
 * emerald-gradient right stroke and centre dot. Colours sampled
 * from the final logo artwork. */
export function AdlixMark({ className = "h-5 w-5", monochrome = false }: AdlixMarkProps) {
  return (
    <svg viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" className={cn("shrink-0", className)} role="img" aria-label="Adlix">
      <defs>
        <linearGradient id="adlix-emerald" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#01C271" />
          <stop offset="55%" stopColor="#009C5C" />
          <stop offset="100%" stopColor="#007D49" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill="#222222" />
      <path d="M224 100 Q252 52 302 92 L410 410" fill="none" stroke={monochrome ? "#F0F0F0" : "url(#adlix-emerald)"} strokeWidth="72" strokeLinecap="round" />
      <path d="M122 410 L224 100" fill="none" stroke="#F0F0F0" strokeWidth="72" strokeLinecap="round" />
      <circle cx="256" cy="278" r="24" fill={monochrome ? "#F0F0F0" : "#009C5C"} />
    </svg>
  );
}

export const AdlixLogo = AdlixMark;
export default AdlixMark;
