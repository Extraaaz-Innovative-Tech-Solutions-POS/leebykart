"use client";

import { Coins } from "lucide-react";
import { useTranslations } from "next-intl";
import { InfoTip } from "@/components/ui/info-tip";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useLoyaltyEarnRule } from "@/hooks/use-loyalty-earn-rule";
import { estimateEarnedPoints } from "@/lib/loyalty/earn-estimate";
import { cn } from "@/lib/utils";

/**
 * "You'll earn about N points" — on the product page, in the cart and at the
 * checkout, from the same arithmetic the award uses (`estimateEarnedPoints`),
 * so what the shopper is told and what they are given agree.
 *
 * Draws nothing until the store's rate is known, when loyalty is off, when the
 * shopper cannot earn (an admin, a seller), and when the amount comes to less
 * than a point. `amount` is the goods after their own discounts, in the store's
 * currency — the same figure the prices are held in, before they are converted
 * for display; `excluded` is the part points will pay for.
 *
 * Shared by every theme: the line is the same wherever it is placed.
 */
export function EarnPointsNote({
  amount,
  excluded = 0,
  variant,
  className,
}: {
  amount: number;
  excluded?: number;
  /** `item` on a product page, `order` in the cart and at the checkout. */
  variant: "item" | "order";
  className?: string;
}) {
  const t = useTranslations();
  const tr = useFallbackTranslator(t);
  const rule = useLoyaltyEarnRule();
  const points = estimateEarnedPoints(rule, amount, excluded);
  if (points <= 0) return null;

  return (
    <p
      data-slot="earn-points-note"
      className={cn("flex items-center gap-1.5 text-sm text-muted-foreground", className)}
    >
      <Coins className="size-4 shrink-0 text-store-link" aria-hidden="true" />
      <span>
        {variant === "item"
          ? tr("common.earnPointsItem", "Earn about {points} points with this item", { points })
          : tr("common.earnPointsOrder", "You'll earn about {points} points on this order", { points })}
      </span>
      <InfoTip
        text={tr(
          "common.earnPointsHint",
          "They're yours to spend after delivery and the return window.",
        )}
      />
    </p>
  );
}
