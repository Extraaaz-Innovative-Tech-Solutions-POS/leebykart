import "server-only";
import type { Types } from "mongoose";
import { LoyaltyTransaction, Order, getSettingsLean } from "@/models";
import { rewardHoldStatus, type RewardHoldOrderLike, type RewardHoldState } from "@/lib/rewards/hold";

/**
 * The orders whose points a customer is still waiting for, and why: for the
 * Points page, which used to say only how many were waiting and that they would
 * come "after delivery and the return window".
 *
 * Read the way the release job reads them (`rewardHoldStatus`), from the orders
 * that earned them (`order_pending` rows), so a guest order the customer later
 * claimed is theirs here too. Soonest first: the ones about to be released, then
 * those with a date, then those waiting on a payment, then those not delivered.
 */
export interface PendingOrderPoints {
  orderId: string;
  orderNumber: string;
  /** What the order's points come to now, less what refunds have taken back. */
  points: number;
  state: RewardHoldState;
  /** When the return window ends, for `window`; the points follow it. */
  releasesOn?: Date;
}

/** The order fields the hold reads; the same the release job loads. */
const HOLD_FIELDS =
  "_id orderNumber subOrders loyalty paymentStatus paymentMethod channel stripePaymentIntentId paymentCustody preorderOutstandingAmount preorderBalancePaidAt returnTerms createdAt status items";

const RANK: Record<RewardHoldState, number> = { soon: 0, window: 1, payment: 2, delivery: 3 };

export async function pendingOrderPoints(
  profileId: string | Types.ObjectId,
  options: { limit?: number; now?: Date } = {},
): Promise<{ orders: PendingOrderPoints[]; more: number }> {
  const limit = Math.max(1, options.limit ?? 10);
  const now = options.now ?? new Date();

  const rows = await LoyaltyTransaction.find({ customerProfileId: profileId, kind: "order_pending" })
    .sort({ createdAt: -1 })
    .limit(200)
    .select("orderId")
    .lean<Array<{ orderId?: Types.ObjectId }>>();
  const orderIds = [...new Set(rows.flatMap((row) => (row.orderId ? [String(row.orderId)] : [])))];
  if (orderIds.length === 0) return { orders: [], more: 0 };

  const [orders, settings] = await Promise.all([
    Order.find({
      _id: { $in: orderIds },
      "loyalty.pointsAwarded": { $gt: 0 },
      "loyalty.releasedAt": { $exists: false },
    })
      .select(HOLD_FIELDS)
      .lean<
        Array<
          RewardHoldOrderLike & {
            _id: Types.ObjectId;
            orderNumber?: string;
            loyalty?: { pointsAwarded?: number; pointsReversed?: number };
          }
        >
      >(),
    getSettingsLean(),
  ]);

  const waiting: Array<PendingOrderPoints & { placedAt: number }> = [];
  for (const order of orders) {
    const points = Math.floor(
      Number(order.loyalty?.pointsAwarded || 0) - Number(order.loyalty?.pointsReversed || 0),
    );
    if (!(points > 0)) continue;
    const hold = rewardHoldStatus(order, settings, now);
    if (!hold) continue;
    waiting.push({
      orderId: String(order._id),
      orderNumber: String(order.orderNumber || ""),
      points,
      state: hold.state,
      ...(hold.until ? { releasesOn: hold.until } : {}),
      placedAt: order.createdAt ? new Date(order.createdAt).getTime() : 0,
    });
  }

  waiting.sort(
    (a, b) =>
      RANK[a.state] - RANK[b.state] ||
      (a.releasesOn?.getTime() ?? 0) - (b.releasesOn?.getTime() ?? 0) ||
      b.placedAt - a.placedAt,
  );
  return {
    orders: waiting.slice(0, limit).map(({ placedAt: _placedAt, ...order }) => order),
    more: Math.max(0, waiting.length - limit),
  };
}
