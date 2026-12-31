"use client";

import React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "@/lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;

export function ActionTooltip({
  label,
  shortcut,
  side = "bottom",
  children,
}: {
  label: string;
  shortcut?: string;
  side?: "top" | "right" | "bottom" | "left";
  children: React.ReactNode;
}) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className={cn(
            "z-[70] select-none rounded-lg border border-[var(--border)] bg-[var(--foreground)] px-2.5 py-1 text-[11px] font-medium text-[var(--background)] shadow-lg",
            "animate-in fade-in-0 zoom-in-95 duration-150"
          )}
        >
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <span>{label}</span>
            {shortcut && (
              <kbd className="rounded bg-[var(--background)]/15 px-1 py-0.5 font-mono text-[10px] opacity-85">
                {shortcut}
              </kbd>
            )}
          </span>
          <TooltipPrimitive.Arrow className="fill-[var(--foreground)]" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
