"use client";

import type { LucideIcon } from "lucide-react";
import { ChevronRight } from "lucide-react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

export type KartTone = "accent" | "money" | "warn" | "danger" | "neutral";

const TONE: Record<KartTone, { icon: string; ring: string }> = {
  accent: { icon: "bg-kart-accent-soft text-kart-accent", ring: "hover:border-kart-accent/40" },
  money: { icon: "bg-kart-money-soft text-kart-money", ring: "hover:border-kart-money/40" },
  warn: { icon: "bg-kart-warn-soft text-kart-warn", ring: "hover:border-kart-warn/40" },
  danger: { icon: "bg-kart-danger-soft text-kart-danger", ring: "hover:border-kart-danger/40" },
  neutral: { icon: "bg-kart-line text-kart-ink", ring: "hover:border-kart-ink/20" },
};

/** One thing the seller should do now: what, why, and a single tap to do it. */
export function ActionCard({
  icon: Icon,
  tone = "accent",
  title,
  description,
  cta,
  onSelect,
  className,
}: {
  icon: LucideIcon;
  tone?: KartTone;
  title: string;
  description?: string;
  cta?: string;
  onSelect?: () => void;
  className?: string;
}) {
  const t = TONE[tone];
  return (
    <motion.button
      type="button"
      onClick={onSelect}
      whileTap={{ scale: 0.98 }}
      className={cn(
        "flex w-full items-center gap-3 rounded-[20px] border border-transparent bg-kart-surface p-4 text-left shadow-kart transition-colors",
        t.ring,
        className,
      )}
    >
      <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-2xl", t.icon)}>
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold leading-tight text-kart-ink">{title}</span>
        {description ? <span className="mt-0.5 block text-xs leading-snug text-kart-ink-soft">{description}</span> : null}
      </span>
      {cta ? (
        <span className="hidden shrink-0 text-xs font-semibold text-kart-accent sm:block">{cta}</span>
      ) : null}
      <ChevronRight className="size-4 shrink-0 text-kart-ink-soft" aria-hidden />
    </motion.button>
  );
}
