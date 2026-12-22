import "server-only";
import {
  orderPayoutHoldCutoff,
  orderPayoutHoldDays,
  isPastPayoutHold,
} from "@/lib/vendors/vendor-earnings";
import {
  isPlatformSettled,
  type PaymentCustodyOrder,
} from "@/lib/payments/payment-custody";
import type { CodCustodySubOrder } from "@/lib/payments/cod-collection";
import { hasUncollectedPreorderBalance } from "@/lib/orders/order-payment-status";
import { PAYMENT_STATUS } from "@/config/app.config";
import type { ReturnPolicySettingsLike, ReturnTermsLike } from "@/lib/returns/return-policy";

const DAY_MS = 24 * 60 * 60 * 1000;

/** One consignment, as the reward hold reads it. */
export interface RewardHoldSubOrderLike {
  vendorId?: unknown;
  status?: string | null;
  deliveredAt?: Date | string | null;
  paymentStatus?: string | null;
  codCollectedBy?: string | null;
  fulfillment?: { method?: string } | null;
}

/** The order fields the reward hold reads. */
export interface RewardHoldOrderLike {
  createdAt?: Date | string | null;
  status?: string | null;
  paymentStatus?: string | null;
  paymentMethod?: string | null;
  channel?: string | null;
  stripePaymentIntentId?: string | null;
  paymentCustody?: string | null;
  preorderOutstandingAmount?: number;
  preorderBalancePaidAt?: Date | string | null;
  returnTerms?: ReturnTermsLike | null;
  items?: ReadonlyArray<
    { vendorId?: unknown; returnWindowDays?: number | null } | null | undefined
  > | null;
  subOrders?: ReadonlyArray<RewardHoldSubOrderLike | null | undefined> | null;
}

/** This order's consignments, narrowed to one vendor's and never a cancelled one. */
function liveSubOrders(
  order: RewardHoldOrderLike,
  wanted: string | null,
): RewardHoldSubOrderLike[] {
  return (order.subOrders || []).filter(
    (sub): sub is RewardHoldSubOrderLike =>
      Boolean(sub) &&
      sub!.status !== "cancelled" &&
      (wanted === null || String(sub!.vendorId ?? "") === wanted),
  );
}

/** What a caller can change about how the hold is judged. */
export interface RewardHoldOptions {
  /**
   * Whether the platform itself must be holding the shopper's money. A
   * referral reward waits for that money by default. Affiliate commissions
   * use false: vendor-held sales fund their share through commission invoices.
   * Loyalty points are a promise
   * to the shopper, funded by the store, so what matters is that the shopper
   * paid — not who was handed the cash. See {@link LOYALTY_HOLD_OPTIONS}.
   */
  requireCustody?: boolean;
}

/**
 * The hold loyalty points are judged by: delivered, past the return window,
 * and paid — but not "paid to the platform". A vendor-collected COD sale and a
 * counter sale taken in cash or on the seller's own terminal are paid sales
 * whose points the shopper has earned; judging them by custody left those
 * points pending for good.
 */
export const LOYALTY_HOLD_OPTIONS: RewardHoldOptions = { requireCustody: false };

/**
 * Whether the shopper's money for this consignment is actually in the
 * store's hands — the exact custody rule `buildPayableOrderFilter` uses to
 * decide the same question for a vendor payout, read here as a plain
 * predicate instead of a Mongo filter. A sale still owing a pre-order
 * balance, or one settled some way `isPlatformSettled` does not recognise
 * (a vendor's own COD collection, a vendor's own card terminal), is not
 * "in hand" by this rule — exactly as it is not payable by that one.
 *
 * With `requireCustody` off the last of those goes: the sale still has to be
 * paid, but whose hands the money reached no longer matters.
 */
function moneyInHand(
  order: RewardHoldOrderLike,
  sub: RewardHoldSubOrderLike,
  requireCustody: boolean,
): boolean {
  if (
    hasUncollectedPreorderBalance(
      order as Parameters<typeof hasUncollectedPreorderBalance>[0],
    )
  ) {
    return false;
  }

  const orderSettled = (
    [
      PAYMENT_STATUS.PAID,
      PAYMENT_STATUS.PARTIALLY_PAID,
      PAYMENT_STATUS.PARTIALLY_REFUNDED,
      PAYMENT_STATUS.REFUNDED,
    ] as readonly string[]
  ).includes(String(order.paymentStatus || ""));
  if (!orderSettled) return false;

  // A sub-order with no payment field of its own defers to the order's,
  // exactly as `resolveSubOrderPaymentStatus` does.
  if (
    sub.paymentStatus != null &&
    sub.paymentStatus !== PAYMENT_STATUS.PAID &&
    sub.paymentStatus !== PAYMENT_STATUS.PARTIALLY_REFUNDED
  ) {
    return false;
  }

  if (!requireCustody) return true;

  return isPlatformSettled(
    order as PaymentCustodyOrder,
    sub as CodCustodySubOrder,
  );
}

/**
 * Whether every one of this order's (or one vendor's) consignments has
 * cleared the reward hold: delivered, past `orderPayoutHoldCutoff` — the
 * same hold a vendor payout waits out — and its money actually in hand.
 *
 * An order (or a vendor's slice of it) with no live consignment at all
 * holds nothing back by mistake: it answers false, not vacuously true.
 */
export function isRewardHoldOver(
  order: RewardHoldOrderLike | null | undefined,
  settings: ReturnPolicySettingsLike | null | undefined,
  now: Date = new Date(),
  vendorId?: unknown,
  options: RewardHoldOptions = {},
): boolean {
  if (!order) return false;
  const wanted =
    vendorId === undefined || vendorId === null ? null : String(vendorId);
  const requireCustody = options.requireCustody !== false;

  const subs = liveSubOrders(order, wanted);
  if (subs.length === 0) return false;

  const cutoff = orderPayoutHoldCutoff(order, settings, now, vendorId);

  return subs.every((sub) => {
    if (sub.status !== "delivered") return false;
    if (!isPastPayoutHold(sub, cutoff)) return false;
    return moneyInHand(order, sub, requireCustody);
  });
}

/**
 * When the reward hold is expected to clear, for display only — never the
 * value a release job itself decides against; `isRewardHoldOver` does that.
 * Null while any live consignment is undelivered, since there is nothing to
 * count the hold from yet.
 */
export function estimatedRewardHoldUntil(
  order: RewardHoldOrderLike | null | undefined,
  settings: ReturnPolicySettingsLike | null | undefined,
  vendorId?: unknown,
): Date | null {
  if (!order) return null;
  const wanted =
    vendorId === undefined || vendorId === null ? null : String(vendorId);

  const subs = liveSubOrders(order, wanted);
  if (subs.length === 0) return null;
  if (subs.some((sub) => sub.status !== "delivered")) return null;

  const deliveredTimes = subs.map((sub) =>
    sub.deliveredAt ? new Date(sub.deliveredAt).getTime() : NaN,
  );
  if (deliveredTimes.some((time) => !Number.isFinite(time))) return null;

  const days = orderPayoutHoldDays(order, settings, vendorId);
  const last = Math.max(...deliveredTimes);
  return new Date(last + days * DAY_MS);
}

/** Why an order's points have not been released yet, as the shopper is told it. */
export type RewardHoldState =
  /** A consignment has not arrived: there is nothing to count the return window from yet. */
  | "delivery"
  /** Everything arrived and the return window is running; the points follow its end. */
  | "window"
  /** Delivered and past the window, but the order is not (fully) paid for. */
  | "payment"
  /** Nothing is holding them: the hourly release job has only to come round. */
  | "soon";

/**
 * Why an order's points are still waiting and, when it is known, until when —
 * for the shopper's Points page. Judged the loyalty way (see
 * {@link LOYALTY_HOLD_OPTIONS}), the way the release job judges it, so what the
 * page says and what the job does cannot part. Null for an order with no live
 * consignment, whose points there is nothing to wait for.
 */
export function rewardHoldStatus(
  order: RewardHoldOrderLike | null | undefined,
  settings: ReturnPolicySettingsLike | null | undefined,
  now: Date = new Date(),
): { state: RewardHoldState; until: Date | null } | null {
  if (!order) return null;
  const subs = liveSubOrders(order, null);
  if (subs.length === 0) return null;
  if (subs.some((sub) => sub.status !== "delivered")) return { state: "delivery", until: null };

  const until = estimatedRewardHoldUntil(order, settings);
  if (until && until.getTime() > now.getTime()) return { state: "window", until };
  if (isRewardHoldOver(order, settings, now, undefined, LOYALTY_HOLD_OPTIONS)) {
    return { state: "soon", until: null };
  }
  return { state: "payment", until: null };
}

/** How long an order still on its way waits before the release job looks at it again. */
export const REWARD_RECHECK_UNDELIVERED_MS = 12 * 60 * 60 * 1000;
/** An order with no live consignment left: nothing can change soon. */
export const REWARD_RECHECK_IDLE_MS = 7 * DAY_MS;

/**
 * When the release job should next look at an order's loyalty points — the
 * order's place in the job's queue, so an order that cannot be released yet
 * goes to the back of it instead of sitting at the front.
 *
 * Now, if the hold (judged the loyalty way, see {@link LOYALTY_HOLD_OPTIONS})
 * is already over: an order paid after it was delivered, or a counter sale, can
 * be released at once. Otherwise exactly when the hold ends once every live
 * consignment is delivered. Before that nothing says when the last parcel will
 * arrive, so the order is looked at again half a day later; a parcel delivered
 * in between turns that into an exact time on the next look. An order with no
 * live consignment left cannot change soon, so it waits a week.
 */
export function nextRewardCheckAt(
  order: RewardHoldOrderLike | null | undefined,
  settings: ReturnPolicySettingsLike | null | undefined,
  now: Date = new Date(),
): Date {
  const subs = order ? liveSubOrders(order, null) : [];
  if (subs.length === 0) return new Date(now.getTime() + REWARD_RECHECK_IDLE_MS);
  if (isRewardHoldOver(order, settings, now, undefined, LOYALTY_HOLD_OPTIONS)) return now;
  if (subs.some((sub) => sub.status !== "delivered")) {
    return new Date(now.getTime() + REWARD_RECHECK_UNDELIVERED_MS);
  }
  const until = estimatedRewardHoldUntil(order, settings);
  if (until && until.getTime() > now.getTime()) return until;
  // Delivered and past the window, yet not released: something other than time
  // (an unpaid balance, a consignment still to be paid) is holding it.
  return new Date(now.getTime() + REWARD_RECHECK_UNDELIVERED_MS);
}
