import { computePointsFromRewardableAmount } from "@/lib/customers/loyalty";
import { effectiveSpendPerPoint } from "@/lib/loyalty/tier-rules";

/**
 * What a shopper is told they will earn, worked out the way the award works it
 * out (`awardOrderLoyaltyPoints`): whole points of what the goods came to after
 * their own discounts, less the part points or reward credit paid for, at the
 * store's rate — a customer's tier makes each point cost less.
 *
 * Free of `server-only` and of any import that is not: the product page, the
 * cart and the checkout all ask it, in the browser.
 */
export interface LoyaltyEarnRule {
  /** Whether points are earned at all: loyalty is on, and this shopper can earn. */
  enabled: boolean;
  /** What a shopper spends in the store's currency for each point. */
  spendPerPoint: number;
  /** The extra, in percent, the shopper's tier earns on every order; 0 for a guest. */
  bonusPercent: number;
}

/**
 * @param rewardable The goods after their own discounts and the coupon's share —
 *   never shipping, tax or duty — in the store's currency.
 * @param excluded The part paid with points (or reward credit), which earns nothing.
 */
export function estimateEarnedPoints(
  rule: LoyaltyEarnRule | null | undefined,
  rewardable: number,
  excluded = 0,
): number {
  if (!rule?.enabled) return 0;
  const amount = Number(rewardable);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return computePointsFromRewardableAmount(
    amount,
    Number.isFinite(Number(excluded)) ? Number(excluded) : 0,
    effectiveSpendPerPoint(rule.spendPerPoint, rule.bonusPercent),
  );
}
