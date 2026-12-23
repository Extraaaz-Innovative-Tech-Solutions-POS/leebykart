"use client";

import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

/** A filter pill; the selected one fills with the accent. */
export function Chip({
  selected,
  children,
  count,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { selected?: boolean; count?: number }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      {...props}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors",
        selected
          ? "border-kart-ink bg-kart-ink text-white"
          : "border-kart-line bg-kart-surface text-kart-ink hover:border-kart-ink/30",
        props.className,
      )}
    >
      {children}
      {count != null ? (
        <span className={cn("tabular-nums text-xs", selected ? "text-white/70" : "text-kart-ink-soft")}>{count}</span>
      ) : null}
    </button>
  );
}

type PrimaryTone = "accent" | "ink" | "money";

/** The primary action's look, for a link that should read as the screen's main button. */
export function primaryButtonClass(tone: PrimaryTone = "accent", className?: string) {
  return cn(
    "relative inline-flex h-13 w-full items-center justify-center gap-2 rounded-2xl px-5 text-base font-semibold shadow-kart transition-[transform,opacity] active:scale-[0.98] disabled:opacity-60",
    tone === "accent" && "bg-kart-accent text-kart-on-accent",
    tone === "ink" && "bg-kart-ink text-white",
    tone === "money" && "bg-kart-money text-white",
    className,
  );
}

/** The one big action on a screen or sheet. */
export function PrimaryButton({
  children,
  loading,
  tone = "accent",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; tone?: PrimaryTone }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || loading}
      className={primaryButtonClass(tone, props.className)}
    >
      {loading ? <span className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden /> : null}
      {children}
    </button>
  );
}

/** What an empty screen says instead of "No data": why it is empty and the next step. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn("flex flex-col items-center rounded-[28px] bg-kart-surface px-6 py-12 text-center shadow-kart", className)}
    >
      <span className="flex size-16 items-center justify-center rounded-3xl bg-kart-accent-soft text-kart-accent">
        <Icon className="size-7" aria-hidden />
      </span>
      <h3 className="mt-4 text-lg font-semibold tracking-tight">{title}</h3>
      {description ? <p className="mt-1 max-w-sm text-sm text-kart-ink-soft">{description}</p> : null}
      {action ? <div className="mt-5 w-full max-w-xs">{action}</div> : null}
    </motion.div>
  );
}

/** A screen's title block. */
export function ScreenHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-kart-ink-soft">{subtitle}</p> : null}
      </div>
      {action}
    </header>
  );
}

/** A grey block that stands in for content while it loads. */
export function Shimmer({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-[20px] bg-kart-line/70", className)} />;
}

export function ProductGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 sm:gap-4" aria-busy="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="grid gap-2">
          <Shimmer className="aspect-square" />
          <Shimmer className="h-4 w-3/4 rounded-full" />
          <Shimmer className="h-4 w-1/3 rounded-full" />
        </div>
      ))}
    </div>
  );
}
