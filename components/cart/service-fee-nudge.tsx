"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

type ServiceFeeNudgeProps = {
  /** `serviceFeeWaiverGap`: how much more the goods need; null hides the line. */
  gap: number | null;
  /** The fee's name as the shopper sees it. */
  name: string;
  formatPrice: (amount: number) => string;
  className?: string;
};

/**
 * "Add X more and there's no service fee" under the cart's fee — only while
 * the store waives the fee above an amount and the goods are short of it.
 * Once they reach it the fee's row goes, and nothing says so in its place.
 */
export function ServiceFeeNudge({ gap, name, formatPrice, className }: ServiceFeeNudgeProps) {
  const t = useTranslations();
  if (!(gap !== null && gap > 0)) return null;
  const amount = formatPrice(gap);
  return (
    // Polite: the amount changes on every quantity edit.
    <p aria-live="polite" className={cn("text-xs text-muted-foreground", className)}>
      {t.has("cart.serviceFeeWaiverGap")
        ? t("cart.serviceFeeWaiverGap", { amount, name })
        : `Add ${amount} more and there's no ${name}.`}
    </p>
  );
}
