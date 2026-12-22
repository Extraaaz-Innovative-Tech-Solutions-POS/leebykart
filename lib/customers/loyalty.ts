import type { LoyaltyTier } from "@/types";
import {
  DEFAULT_LOYALTY_TIER_RULES,
  DEFAULT_LOYALTY_TIER_THRESHOLDS,
  effectiveSpendPerPoint,
  tierForPoints,
  type LoyaltyTierRules,
} from "@/lib/loyalty/tier-rules";

/**
 * The loyalty rules, with no database in sight.
 *
 * Deliberately free of `server-only` and of any import beyond the shared types
 * and the other pure loyalty rules, exactly as `lib/order-payment-status.ts` is: the same thresholds decide what
 * the write path stores (`lib/customer.ts`), what the backfill reconstructs,
 * and what the admin customer form previews in the browser. A client component
 * cannot import `lib/customer.ts` — it pulls in Mongoose — so the rules live
 * here and that module re-exports them.
 */

/** The store setting the switch reads — `orders` in the settings document. */
export interface LoyaltyProgramSettingsLike {
  loyaltyEnabled?: boolean | null;
}

/**
 * Whether the store runs the loyalty programme: the switch on Settings →
 * Loyalty, on for a store that never chose.
 *
 * Off, paid orders earn nothing (and are not paid back later), nobody can spend
 * points, and the points pages, the earn lines and every loyalty screen in the
 * admin are out of sight. What customers hold is kept as it is: points already
 * pending keep becoming spendable without a word, refunds keep taking points
 * back and giving spent ones back, and expiry waits until the programme is on
 * again. Server code reads it from the settings document (`loyaltyProgramOn` in
 * lib/loyalty/program.ts); client code from `useAppSettings().loyaltyEnabled`.
 */
export function isLoyaltyOn(orders: LoyaltyProgramSettingsLike | null | undefined): boolean {
  return orders?.loyaltyEnabled !== false;
}

/**
 * The tier thresholds a store starts with, in points earned within the tier
 * window. The store's own come from settings — see `loyaltyTierRules` in
 * lib/loyalty/tier-rules.ts, which also holds the tier's Mongo expression.
 */
export const LOYALTY_THRESHOLDS = {
  bronze: 0,
  ...DEFAULT_LOYALTY_TIER_THRESHOLDS,
} as const;

/**
 * Compute the loyalty tier from the points earned in the tier window, by the
 * store's rules or, with none given, the default ones.
 */
export function computeLoyaltyTier(
  points: number,
  rules: LoyaltyTierRules = DEFAULT_LOYALTY_TIER_RULES,
): LoyaltyTier {
  return tierForPoints(points, rules);
}

/**
 * How much a customer spends, in the store currency, for each point — the
 * store's `orders.loyaltySpendPerPoint`.
 *
 * Points used to be one per whole currency unit, which is a dollar in one
 * store and a taka in another. The tiers above are counted in points, so a
 * single 5,000৳ order made a taka store's customer Platinum. The default keeps
 * that rule for the stores it suits; a taka store sets 100 and its customers
 * climb the tiers at the pace a dollar store's do.
 */
export const DEFAULT_LOYALTY_SPEND_PER_POINT = 1;
export const MIN_LOYALTY_SPEND_PER_POINT = 0.01;
export const MAX_LOYALTY_SPEND_PER_POINT = 1_000_000;

/** A usable rate: a positive, finite amount, or the default. */
export function normalizeSpendPerPoint(value: unknown): number {
  const rate = Number(value);
  return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_LOYALTY_SPEND_PER_POINT;
}

/**
 * The whole points in an amount. Trimmed the way `roundMoney` trims, so 0.3 at
 * 0.1 per point is 3 points rather than the 2 that binary floating point would
 * floor it to.
 */
function wholePoints(amount: number, spendPerPoint: number): number {
  const points = Number((amount / normalizeSpendPerPoint(spendPerPoint)).toPrecision(12));
  return Math.max(0, Math.floor(points));
}

/**
 * The rate an order earns at: the one stamped on it when its points were
 * awarded, one point per unit for an order awarded before stores had a rate,
 * and today's rate for an order not awarded yet. When the customer's tier paid
 * a bonus on the order, the bonus (stamped beside the rate) is counted too: a
 * 25% bonus makes a point cost four fifths of the rate.
 *
 * Reversals and the backfill read it, so a rate or a bonus changed later never
 * re-prices points already given: a refund takes back what the order earned,
 * not what it would earn today.
 */
export function orderSpendPerPoint(
  loyalty:
    | {
        pointsAwarded?: number | null;
        spendPerPoint?: number | null;
        tierBonusPercent?: number | null;
      }
    | null
    | undefined,
  storeSpendPerPoint: unknown,
): number {
  if (loyalty?.spendPerPoint != null) {
    return effectiveSpendPerPoint(
      normalizeSpendPerPoint(loyalty.spendPerPoint),
      loyalty.tierBonusPercent,
    );
  }
  if (loyalty?.pointsAwarded != null) return DEFAULT_LOYALTY_SPEND_PER_POINT;
  return normalizeSpendPerPoint(storeSpendPerPoint);
}

/**
 * Compute loyalty points earned from an order total: one for every
 * `spendPerPoint` spent, whole points only.
 */
export function computePointsFromOrder(
  orderTotal: number,
  spendPerPoint: number = DEFAULT_LOYALTY_SPEND_PER_POINT,
): number {
  return wholePoints(orderTotal, spendPerPoint);
}

/**
 * Points earned on a merchandise-base order: whole points of the rewardable
 * amount, minus whatever part of it was paid with reward-sourced store credit
 * (D8 — a reward paying for part of an order should not itself mint more
 * reward).
 */
export function computePointsFromRewardableAmount(
  rewardableAmount: number,
  creditExcluded: number,
  spendPerPoint: number = DEFAULT_LOYALTY_SPEND_PER_POINT,
): number {
  const base = Math.max(0, rewardableAmount - Math.max(0, creditExcluded));
  return wholePoints(base, spendPerPoint);
}

/**
 * The points a merchandise-base order should still carry once its refunds are
 * accounted for: the rewardable amount (minus the reward-credit-funded part),
 * scaled down by the fraction of merchandise refunded so far.
 *
 * A fully refunded order (`refundedMerchandise >= rewardableAmount`) scales to
 * zero; an order with nothing left to reward (`rewardableAmount <= 0`) also
 * targets zero rather than dividing by it.
 */
export function computeMerchandiseTargetPoints(
  rewardableAmount: number,
  creditExcluded: number,
  refundedMerchandise: number,
  spendPerPoint: number = DEFAULT_LOYALTY_SPEND_PER_POINT,
): number {
  const base = Math.max(0, rewardableAmount - Math.max(0, creditExcluded));
  const refundRatio =
    rewardableAmount > 0 ? Math.max(0, refundedMerchandise) / rewardableAmount : 1;
  const remainingFraction = Math.max(0, 1 - refundRatio);
  return wholePoints(base * remainingFraction, spendPerPoint);
}

/**
 * The signed point delta a merchandise-base order's refunds imply, counting
 * what has already been reversed — the same shape as
 * {@link computeRefundPointDelta}, but against the proportional merchandise
 * target rather than a refunded-total ratio, since a merchandise-base order's
 * `rewardableAmount` already excludes shipping, tax and duty.
 *
 * SIGNED, deliberately, for the same reason as `computeRefundPointDelta`: a
 * refund the gateway later rejected has to give points back.
 */
export function computeMerchandiseRefundPointDelta(
  pointsAwarded: number,
  pointsReversed: number,
  rewardableAmount: number,
  creditExcluded: number,
  refundedMerchandise: number,
  spendPerPoint: number = DEFAULT_LOYALTY_SPEND_PER_POINT,
): number {
  const target = computeMerchandiseTargetPoints(
    rewardableAmount,
    creditExcluded,
    refundedMerchandise,
    spendPerPoint,
  );
  return Math.max(0, pointsAwarded) - target - Math.max(0, pointsReversed);
}

/**
 * Return the additional points that must be reversed after cumulative refunds.
 * The whole-point calculation ensures several fractional refunds never exceed
 * the immutable point credit earned by the order.
 */
export function computeRefundPointDelta(
  pointsAwarded: number,
  pointsReversed: number,
  refundedTotal: number,
  /** The rate the order earned at — see `orderSpendPerPoint`. */
  spendPerPoint: number = DEFAULT_LOYALTY_SPEND_PER_POINT,
): number {
  const refundedPoints = wholePoints(Math.max(0, refundedTotal), spendPerPoint);
  // SIGNED, deliberately. What this answers is "how far is `pointsReversed`
  // from what the refunded total implies", and that gap can point either way:
  // a refund the gateway later rejected takes the order's refunded total back
  // down, and the points it took off the shopper have to follow it.
  //
  // Clamping at zero meant they never did. The refund failed, the shopper was
  // never paid, and they were still short the points — silently, because
  // nothing reports a balance that only ever moves one way.
  return (
    Math.min(Math.max(0, pointsAwarded), refundedPoints) -
    Math.max(0, pointsReversed)
  );
}
