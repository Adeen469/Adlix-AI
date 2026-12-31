import React from "react";
import { cn } from "@/lib/utils";

interface AdlixMarkProps {
  className?: string;
  monochrome?: boolean;
}

/**
 * Adlix geometric monogram: precision-tapered architectural "A" arch
 * paired with an emerald keystone chevron representing convergent intelligence.
 */
export function AdlixMark({ className = "h-5 w-5", monochrome = false }: AdlixMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0", className)}
      aria-hidden="true"
    >
      {/* Primary architectural "A" arch */}
      <path
        d="M14.25 4.4C14.75 3.3 15.35 2.9 16 2.9C16.65 2.9 17.25 3.3 17.75 4.4L27.45 27.1C27.75 27.8 27.25 28.6 26.45 28.6H23.05C22.42 28.6 21.88 28.22 21.65 27.64L16 12.1L10.35 27.64C10.12 28.22 9.58 28.6 8.95 28.6H5.55C4.75 28.6 4.25 27.8 4.55 27.1L14.25 4.4Z"
        fill="currentColor"
      />
      {/* Signature emerald keystone chevron bridge */}
      <path
        d="M16 17.6L20.1 22.35L18.45 24.05L16 21.35L13.55 24.05L11.9 22.35L16 17.6Z"
        fill={monochrome ? "currentColor" : "#10A37F"}
      />
    </svg>
  );
}
