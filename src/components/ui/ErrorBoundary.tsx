"use client";

import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  sectionName: string;
  children: React.ReactNode;
  compact?: boolean;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class SectionErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected rendering error.",
    };
  }

  handleRetry = () => {
    this.setState({ hasError: false, message: "" });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      if (this.props.compact) {
        return (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-[11px] text-[var(--muted-foreground)]"
          >
            <span className="truncate">{this.props.sectionName} unavailable</span>
            <button
              type="button"
              onClick={this.handleRetry}
              className="shrink-0 font-medium text-[var(--foreground)] hover:underline"
            >
              Retry
            </button>
          </div>
        );
      }

      return (
        <div
          role="alert"
          className="flex flex-col items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 text-sm text-[var(--foreground)]"
        >
          <div className="flex items-center gap-2 font-medium text-amber-500">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{this.props.sectionName} encountered an issue</span>
          </div>
          <p className="text-xs text-[var(--muted-foreground)]">{this.state.message}</p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry section
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
