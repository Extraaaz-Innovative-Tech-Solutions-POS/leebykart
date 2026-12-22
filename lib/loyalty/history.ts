import "server-only";
import type { Types } from "mongoose";
import { LoyaltyTransaction, Order } from "@/models";
import type { LoyaltyTransactionKind } from "@/models";

/**
 * What moved a customer's points, newest first: the ledger rows as the admin
 * Loyalty tab and the customer's Points page both list them.
 *
 * A row's `points` is signed and `state` says which balance it moved — a
 * pending row is points waiting to be released, an available one is points the
 * customer can spend now (or no longer can).
 */
export interface LoyaltyHistoryRow {
  id: string;
  kind: LoyaltyTransactionKind;
  points: number;
  state: "pending" | "available";
  countsTowardTier: boolean;
  /** The admin's reason for a manual change. Left off for the customer's own view. */
  note?: string;
  orderId?: string;
  /** The order's number, for the rows that belong to one. */
  orderNumber?: string;
  createdAt: Date;
}

export async function loyaltyHistory(
  profileId: string | Types.ObjectId,
  options: {
    limit?: number;
    notes?: boolean;
    /** A condition on the rows to continue after (the shopper app's list cursor). */
    after?: Record<string, unknown>;
  } = {},
): Promise<LoyaltyHistoryRow[]> {
  const rows = await LoyaltyTransaction.find({
    customerProfileId: profileId,
    ...(options.after ? { $and: [options.after] } : {}),
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(Math.max(1, Math.min(200, options.limit ?? 30)))
    .select("kind points state countsTowardTier note orderId createdAt")
    .lean<
      Array<{
        _id: Types.ObjectId;
        kind: LoyaltyTransactionKind;
        points: number;
        state: "pending" | "available";
        countsTowardTier: boolean;
        note?: string;
        orderId?: Types.ObjectId;
        createdAt: Date;
      }>
    >();

  const orderIds = [...new Set(rows.flatMap((row) => (row.orderId ? [String(row.orderId)] : [])))];
  const numbers = new Map<string, string>();
  if (orderIds.length > 0) {
    const orders = await Order.find({ _id: { $in: orderIds } })
      .select("orderNumber")
      .lean<Array<{ _id: Types.ObjectId; orderNumber?: string }>>();
    for (const order of orders) {
      if (order.orderNumber) numbers.set(String(order._id), order.orderNumber);
    }
  }

  return rows.map((row) => ({
    id: String(row._id),
    kind: row.kind,
    points: row.points,
    state: row.state,
    countsTowardTier: row.countsTowardTier,
    ...(options.notes && row.note ? { note: row.note } : {}),
    ...(row.orderId
      ? {
          orderId: String(row.orderId),
          ...(numbers.has(String(row.orderId))
            ? { orderNumber: numbers.get(String(row.orderId)) }
            : {}),
        }
      : {}),
    createdAt: row.createdAt,
  }));
}
