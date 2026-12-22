// Direct model imports and no `server-only`, like loyalty-liability.ts: a plain
// script must be able to load it.
import { LoyaltyTransaction } from "@/models/loyalty-transaction.model";
import { loyaltyProgramOn } from "@/lib/loyalty/program";
import {
  loyaltyLedgerDrift,
  loyaltyLiabilityFrom,
  measureLoyaltyLiability,
  type LoyaltyLedgerDrift,
  type LoyaltyLiabilityMeasure,
} from "@/lib/finance/loyalty-liability";

/**
 * What loyalty points did in a period, for the Finance overview: how many
 * became spendable, how many were spent, how many ran out or were taken back,
 * and what shoppers hold now.
 *
 * Counted in points off the loyalty ledger, which works whether or not the books
 * carry points as a liability (`pnpm loyalty:ledger`), and valued at what a point
 * is worth TODAY, the way the overview's "held by shoppers" line is — a change to
 * the worth re-prices the whole history, so it is a reading, not the books.
 */

export interface LoyaltyPointsActivity {
  currency: string;
  /** What one point is worth now, in `currency`. */
  pointValue: number;
  /** Points that became spendable: an order's reward released, a referral reward, a gift. */
  issued: number;
  issuedFrom: { orders: number; referrals: number; gifts: number };
  /**
   * Points spent on orders, less those that came back: a checkout that was not
   * completed, or a purchase that was refunded.
   */
  redeemed: number;
  /** Points that ran out unused. */
  expired: number;
  /** Points taken back by refunds, or by the store (a correction, an account's forfeit). */
  takenBack: number;
  /** What shoppers hold now, a checkout in progress included. Not for the period: for today. */
  held: number;
  /** Points waiting on an order's return window. For today, like `held`. */
  waiting: number;
}

/** Kinds whose rows the report reads. */
const KINDS = [
  "order_release",
  "referral",
  "adjustment",
  "order_reverse",
  "redemption",
  "redemption_release",
  "redemption_restore",
  "expiry",
] as const;

/**
 * What a row did to what the customer can spend. The recorded figure when the
 * row carries one; for a row older than that, what its kind says it did (see
 * `bucketDeltasOf`).
 */
const AVAILABLE_DELTA = {
  $ifNull: [
    "$availableDelta",
    {
      $cond: [
        { $in: ["$kind", ["order_release", "referral", "adjustment"]] },
        "$points",
        {
          $cond: [
            { $and: [{ $eq: ["$kind", "order_reverse"] }, { $ne: ["$state", "pending"] }] },
            "$points",
            0,
          ],
        },
      ],
    },
  ],
};

interface KindTotals {
  /** Every row's change added up, plus and minus. */
  net: number;
  /** Only the rows that gave points. */
  gained: number;
  /** Only the rows that took points. */
  lost: number;
}

export async function getLoyaltyPointsActivity(
  period: { from: Date; to: Date },
  counted?: LoyaltyLiabilityMeasure,
): Promise<LoyaltyPointsActivity> {
  const [rows, measure] = await Promise.all([
    LoyaltyTransaction.aggregate<{ _id: string } & KindTotals>([
      { $match: { createdAt: { $gte: period.from, $lte: period.to }, kind: { $in: [...KINDS] } } },
      {
        $group: {
          _id: "$kind",
          net: { $sum: AVAILABLE_DELTA },
          gained: { $sum: { $max: [0, AVAILABLE_DELTA] } },
          lost: { $sum: { $min: [0, AVAILABLE_DELTA] } },
        },
      },
    ]),
    counted ?? measureLoyaltyLiability(),
  ]);
  const of = (kind: string): KindTotals =>
    rows.find((row) => row._id === kind) ?? { net: 0, gained: 0, lost: 0 };
  const whole = (value: number) => Math.max(0, Math.round(value));

  const orders = whole(of("order_release").gained);
  const referrals = whole(of("referral").gained);
  const gifts = whole(of("adjustment").gained);
  return {
    currency: measure.currency,
    pointValue: measure.pointValue,
    issued: orders + referrals + gifts,
    issuedFrom: { orders, referrals, gifts },
    // A hold taken at checkout is a row that spends; one given back, and one put
    // back with a refund, are rows that return. What is left is what was spent.
    redeemed: whole(-(of("redemption").net + of("redemption_release").net + of("redemption_restore").net)),
    expired: whole(-of("expiry").net),
    // A refund's rows less any the gateway rejected and put back, and the store's
    // own removals.
    takenBack: whole(-(of("order_reverse").net + of("adjustment").lost)),
    held: measure.points,
    waiting: measure.waiting,
  };
}

/**
 * Everything the Finance overview says about loyalty points, counted once: the
 * period's activity while the store runs the programme, and whether the books
 * still match what shoppers hold (only once the books carry points, on or off:
 * what customers hold is still owed while it is off). Nothing is counted for a
 * store that has neither.
 */
export async function getLoyaltyOverview(period: { from: Date; to: Date }): Promise<{
  activity: LoyaltyPointsActivity | null;
  drift: LoyaltyLedgerDrift | null;
}> {
  const carriesPoints = Boolean(await loyaltyLiabilityFrom());
  const wantsActivity = await loyaltyProgramOn();
  if (!carriesPoints && !wantsActivity) return { activity: null, drift: null };
  const counted = await measureLoyaltyLiability();
  const [activity, drift] = await Promise.all([
    wantsActivity ? getLoyaltyPointsActivity(period, counted) : Promise.resolve(null),
    carriesPoints ? loyaltyLedgerDrift(counted) : Promise.resolve(null),
  ]);
  return { activity, drift };
}
