import { currencyPriceScale, quantizeToCurrency } from "@/lib/intl/money";
import { isLoyaltyOn, type LoyaltyProgramSettingsLike } from "@/lib/customers/loyalty";

/**
 * Spending loyalty points at checkout, with no database in sight.
 *
 * Deliberately free of `server-only`, like lib/customers/loyalty.ts: the
 * checkout page previews what points can pay with the same rules the server
 * applies when the order is placed, so the two cannot disagree about a figure.
 *
 * A point is worth a fixed amount of the store currency, and what points can
 * pay is capped: a share of the order's goods, no more than is due, and no more
 * than the customer holds. The store pays that amount out of its promotions —
 * the seller is paid the full price — so the cap is the store's control over what
 * the programme costs.
 */

/** One point is worth one unit of the store currency. */
export const DEFAULT_LOYALTY_POINT_VALUE = 1;
export const MIN_LOYALTY_POINT_VALUE = 0.01;
export const MAX_LOYALTY_POINT_VALUE = 1_000_000;
/** The share of an order's goods points can pay for, in percent. */
export const DEFAULT_LOYALTY_REDEEM_MAX_PERCENT = 10;
export const DEFAULT_LOYALTY_REDEEM_MIN_POINTS = 0;

/** The store settings the rules read — `orders` in the settings document. */
export interface RedeemSettingsLike extends LoyaltyProgramSettingsLike {
  loyaltyRedeemEnabled?: boolean | null;
  loyaltyPointValue?: number | null;
  loyaltyRedeemMaxPercent?: number | null;
  loyaltyRedeemMinPoints?: number | null;
}

export interface RedeemPolicy {
  /**
   * Whether customers can spend points at all: the store runs the programme
   * (`isLoyaltyOn`) and lets them spend. Spending alone off does not stop
   * earning.
   */
  enabled: boolean;
  /** What one point is worth, in the store currency. */
  pointValue: number;
  /** The most of an order's goods points can pay for, in percent. */
  maxPercent: number;
  /** Fewest points that can be spent at once; 0 for no minimum. */
  minPoints: number;
}

const finite = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** The store's rules, with a default for anything missing or unusable. */
export function redeemPolicy(orders: RedeemSettingsLike | null | undefined): RedeemPolicy {
  const pointValue = finite(orders?.loyaltyPointValue);
  const maxPercent = finite(orders?.loyaltyRedeemMaxPercent);
  const minPoints = finite(orders?.loyaltyRedeemMinPoints);
  return {
    enabled: isLoyaltyOn(orders) && orders?.loyaltyRedeemEnabled !== false,
    pointValue:
      pointValue !== null && pointValue > 0 ? pointValue : DEFAULT_LOYALTY_POINT_VALUE,
    maxPercent:
      maxPercent !== null && maxPercent >= 0 && maxPercent <= 100
        ? maxPercent
        : DEFAULT_LOYALTY_REDEEM_MAX_PERCENT,
    minPoints:
      minPoints !== null && minPoints >= 0
        ? Math.floor(minPoints)
        : DEFAULT_LOYALTY_REDEEM_MIN_POINTS,
  };
}

/**
 * Round down to what the currency can express. A cap rounds down rather than to
 * the nearest: 10% of 99.99 is 9.999, and points must not pay for more than the
 * share the store set.
 */
function floorToCurrency(amount: number, currency: string): number {
  const factor = 10 ** currencyPriceScale(currency);
  const value = Number(amount);
  if (!Number.isFinite(value)) return 0;
  return Math.floor(Number((value * factor).toPrecision(15))) / factor;
}

/** What a number of points pays, in the store currency. */
export function pointsToAmount(points: number, policy: RedeemPolicy, currency: string): number {
  return quantizeToCurrency(Math.max(0, Math.floor(points || 0)) * policy.pointValue, currency);
}

/** Why points cannot be spent right now, when they cannot. */
export type RedeemBlock =
  | "disabled"
  | "debt"
  | "no_points"
  | "nothing_due"
  | "below_minimum";

export interface RedeemQuote {
  /** Whole points the customer may spend on this order; 0 when blocked. */
  maxPoints: number;
  /** What those points pay, in the store currency. */
  maxAmount: number;
  blockedBy?: RedeemBlock;
}

/**
 * How many points a customer may spend on one order.
 *
 * `eligibleAmount` is the order's goods after discounts — what the cap is a
 * share of — and `dueNow` what is left to pay before any credit. Whole points
 * only: the cap, the amount due and the balance each round down to the point.
 */
export function redeemQuote(params: {
  policy: RedeemPolicy;
  currency: string;
  /** What the customer's lots hold. */
  availablePoints: number;
  /** Points they owe; spending is closed while any are. */
  debt?: number;
  eligibleAmount: number;
  dueNow: number;
}): RedeemQuote {
  const none = (blockedBy: RedeemBlock): RedeemQuote => ({ maxPoints: 0, maxAmount: 0, blockedBy });
  const { policy, currency } = params;
  if (!policy.enabled) return none("disabled");
  if ((params.debt ?? 0) > 0) return none("debt");
  const available = Math.max(0, Math.floor(params.availablePoints || 0));
  if (available === 0) return none("no_points");
  const due = Math.max(0, Number(params.dueNow) || 0);
  const eligible = Math.max(0, Number(params.eligibleAmount) || 0);
  if (!(due > 0) || !(eligible > 0)) return none("nothing_due");

  const cap = floorToCurrency((eligible * policy.maxPercent) / 100, currency);
  const room = Math.min(cap, due);
  // Whole points that fit in `room`, tried against the currency's own rounding.
  let points = Math.min(available, Math.floor(room / policy.pointValue + 1e-9));
  while (points > 0 && pointsToAmount(points, policy, currency) > room) points -= 1;
  if (points <= 0 || points < policy.minPoints) return none("below_minimum");
  return { maxPoints: points, maxAmount: pointsToAmount(points, policy, currency) };
}

/**
 * The most points that can pay for part of a bill without paying all of it —
 * for a way of paying that has no means of placing an order with nothing left
 * to collect (the shopper app places by cash on delivery or a gateway, and a
 * gateway asked for nothing fails). One unit of the currency, at least, is
 * left for the chosen method to take.
 */
export function pointsLeavingSomethingDue(
  maxPoints: number,
  due: number,
  policy: RedeemPolicy,
  currency: string,
): number {
  const unit = 1 / 10 ** currencyPriceScale(currency);
  const room = Math.max(0, Number(due) - unit);
  let points = Math.min(
    Math.max(0, Math.floor(maxPoints || 0)),
    Math.floor(room / policy.pointValue + 1e-9),
  );
  while (points > 0 && pointsToAmount(points, policy, currency) > room + 1e-9) points -= 1;
  return Math.max(0, points);
}

/**
 * The points an order uses: what the shopper asked for, held to what is
 * allowed. Never more than the quote says; none when they asked for none.
 */
export function pointsToApply(requested: unknown, quote: RedeemQuote): number {
  const asked = Math.floor(Number(requested) || 0);
  if (!(asked > 0) || quote.maxPoints <= 0) return 0;
  return Math.min(asked, quote.maxPoints);
}
