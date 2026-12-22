import { Types } from "mongoose";
import { Order } from "@/models/order.model";
import { getSettings } from "@/models/settings.model";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import type { IOrder } from "@/types";
import { SETTLED_PAYMENT_STATUSES } from "@/lib/orders/order-payment-status";
import { isCodAdvanceOrder } from "@/lib/payments/cod-advance";
import {
  isPlatformCollectedCod,
  type CodCustodySubOrder,
} from "@/lib/payments/cod-collection";

/**
 * Whether a vendor saying "delivered" may settle this order's cash: only when
 * the vendors collected it themselves. Where the store's courier collects
 * (`isPlatformCollectedCod`), the money is the platform's to confirm — the
 * carrier's delivery event, or an admin — or a vendor could mark a parcel
 * delivered and be paid out of cash nobody took.
 */
export function vendorDeliverySettlesCod(order: {
  subOrders?: Array<(CodCustodySubOrder & { status?: string | null }) | null> | null;
}): boolean {
  return !(order.subOrders ?? []).some(
    (subOrder) =>
      subOrder?.status !== ORDER_STATUS.CANCELLED && isPlatformCollectedCod(subOrder),
  );
}

/**
 * Cash on delivery, recorded at delivery.
 *
 * A COD order is `pending` from the moment it is placed until somebody says
 * the money arrived, and nothing ever said it: no gateway webhook is coming,
 * and marking it paid by hand is a second action a busy shop forgets. So the
 * store ended up with two answers to "what did we take?" — the dashboard and
 * the analytics page counted a delivered COD order as revenue (that is what
 * the `delivered` arm of `COLLECTED_ORDER_MATCH` is for), while the ledger,
 * and therefore Finance, had never heard of it: no charge row, no entries, no
 * vendor payable. On a COD-heavy store that gap is most of the business.
 *
 * Delivery is the event that settles it. The courier handed the goods over and
 * took the cash; that is the whole transaction, and it is the only moment
 * there will ever be. So the order is marked paid here, which puts it through
 * the same door every other payment goes through — `ensureChargeTransaction`
 * writes the charge row and posts the ledger from it — and both screens start
 * reading the same sale.
 *
 * Three guards, and each one is a case where delivery does NOT mean paid:
 *
 *  - **The whole order, not one parcel.** A charge row carries the order total
 *    and cannot be apportioned, so on a split order this waits until the last
 *    consignment is delivered — which is exactly when the order itself becomes
 *    `delivered`. The vendor route already refuses to write a charge row on a
 *    partial collection for the same reason.
 *  - **Only `pending`** — or, on an order sold with an advance, part-paid
 *    once the advance is in. An order already paid, or part-paid any other
 *    way, or refunded has its money accounted for; this must never overwrite
 *    that.
 *  - **Never a pre-order with a balance still owed.** That money is recorded
 *    from the pre-order screen, which checks it against what is owed
 *    (`assertManualPaymentStatusChange` refuses it by hand for the same
 *    reason).
 *
 * Claim-based and idempotent: the guard is part of the update, so the admin
 * route, the vendor route and a carrier webhook can all call it for the same
 * delivery and only the first one does anything.
 *
 * Never throws. The delivery has already been saved and is the thing the
 * person was doing; a bookkeeping step that failed is reconcilable, and the
 * daily ledger scan re-posts from the order anyway.
 */

/** The methods whose money changes hands at the door. */
const DOOR_PAYMENT_METHODS = ["cod", "cash_on_delivery"];

/**
 * Each live consignment's cash at its door, by id — what the courier was asked
 * for. A consignment already collected (a seller recorded their own cash) is
 * left out: its door has nothing more to hand over.
 */
async function collectedAtTheDoor(order: IOrder): Promise<Map<string, number>> {
  const { cashOnDeliveryDue } = await import("@/lib/shipping/carriers/build-request");
  const currency = order.currency || "USD";
  const cash = new Map<string, number>();
  for (const sub of order.subOrders || []) {
    if (!sub?._id || sub.status === ORDER_STATUS.CANCELLED) continue;
    if (SETTLED_PAYMENT_STATUSES.includes(String(sub.paymentStatus || ""))) continue;
    const due = cashOnDeliveryDue({ ...order, paymentMethod: "cod" }, sub, currency);
    cash.set(String(sub._id), due?.amount ?? 0);
  }
  return cash;
}

/** Stamp each door's cash on its consignment, once. */
async function stampDoorCash(orderId: unknown, cash: Map<string, number>) {
  const entries = [...cash.entries()];
  if (entries.length === 0) return;
  const set: Record<string, number> = {};
  const arrayFilters: Record<string, unknown>[] = [];
  entries.forEach(([subOrderId, amount], index) => {
    set[`subOrders.$[door${index}].codCollectedAmount`] = amount;
    arrayFilters.push({
      [`door${index}._id`]: new Types.ObjectId(subOrderId),
      [`door${index}.codCollectedAmount`]: { $exists: false },
    });
  });
  await Order.updateOne({ _id: orderId }, { $set: set }, { arrayFilters }).catch((err) =>
    console.error("Failed to record the cash each door collected:", err),
  );
}

/** Book the refunds that stand for cash a courier did not collect (lib/orders/return-to-sender.ts). */
async function postUncollectedAtDoorRefunds(orderId: unknown): Promise<void> {
  try {
    const { PaymentTransaction } = await import("@/models/payment-transaction.model");
    const rows = await PaymentTransaction.find({
      orderId,
      type: "refund",
      status: "succeeded",
      "metadata.uncollectedAtDoor": true,
    })
      .select("_id grossAmount createdAt")
      .lean<Array<{ _id: unknown; grossAmount?: number; createdAt?: Date }>>();
    if (rows.length === 0) return;
    const { postRefundSafely } = await import("@/lib/finance/post-events");
    for (const row of rows) {
      postRefundSafely({
        orderId,
        amount: Number(row.grossAmount || 0),
        refundId: row._id,
        date: row.createdAt,
      });
    }
  } catch (error) {
    console.error("Failed to book what a courier did not collect:", error);
  }
}

export async function settleCodOnDelivery(orderId: unknown): Promise<boolean> {
  try {
    const now = new Date();
    // What each door collects, read off the order BEFORE the claim: once the
    // consignments read paid, `cashOnDeliveryDue` has nothing left to say.
    const before = await Order.findById(orderId).lean<IOrder | null>();
    if (!before) return false;
    const doorCash = await collectedAtTheDoor(before);
    const claimed = await Order.findOneAndUpdate(
      {
        _id: orderId,
        paymentMethod: { $in: DOOR_PAYMENT_METHODS },
        status: ORDER_STATUS.DELIVERED,
        $and: [
          {
            $or: [
              { preorderOutstandingAmount: { $exists: false } },
              { preorderOutstandingAmount: { $lte: 0 } },
            ],
          },
          {
            $or: [
              // Plain cash on delivery: nothing was paid before the door.
              {
                paymentStatus: PAYMENT_STATUS.PENDING,
                "codAdvance.amount": { $not: { $gt: 0 } },
              },
              // Sold with an advance: the advance is in, the door brings the
              // rest (lib/payments/cod-advance.ts).
              {
                paymentStatus: PAYMENT_STATUS.PARTIALLY_PAID,
                "codAdvance.paidAt": { $exists: true },
              },
            ],
          },
        ],
      },
      {
        $set: {
          paymentStatus: PAYMENT_STATUS.PAID,
          // The consignments move with the order, as they do on every other
          // payment path: a paid order whose sub-orders still read `pending`
          // shows the vendor an unpaid sale and keeps the fulfilment gate shut.
          // Cancelled ones are left alone — nobody collected for those.
          "subOrders.$[live].paymentStatus": PAYMENT_STATUS.PAID,
          "subOrders.$[live].paidAt": now,
        },
        // The day the money arrived, which is what the ledger dates the sale
        // by. `$min` so an order that somehow already carries an earlier one
        // keeps it.
        $min: { paidAt: now },
      },
      {
        returnDocument: "after",
        arrayFilters: [{ "live.status": { $ne: ORDER_STATUS.CANCELLED } }],
      },
    );
    if (!claimed) {
      // Paid already — its rest online before it shipped — and delivered now:
      // the reward for the advance is due all the same.
      if (isCodAdvanceOrder(before)) {
        const { grantCodAdvanceIncentive } = await import("@/lib/orders/cod-advance-incentive");
        await grantCodAdvanceIncentive(orderId);
      }
      return false;
    }

    // What each door handed over — what a refund of that cash reads later. A
    // stamp already written (a person recorded it) is never overwritten.
    await stampDoorCash(claimed._id, doorCash);

    const settings = await getSettings();
    // The store credit that paid the rest is spent with it (R8) — before the
    // charge row, whose ledger posting reads what the credit paid.
    const { settleOrderStoreCredit } = await import("@/lib/store-credit/store-credit");
    await settleOrderStoreCredit(
      claimed as Parameters<typeof settleOrderStoreCredit>[0],
    ).catch((err) =>
      console.error("Failed to settle store credit on COD delivery:", err),
    );
    const { ensureChargeTransaction } = await import(
      "@/lib/payments/payment-transactions"
    );
    // The one door. It turns the pending charge row COD checkout wrote into a
    // succeeded one, posts the ledger off the order, and tells the admins the
    // money came in — the same three things a gateway capture causes.
    await ensureChargeTransaction({
      _id: String(claimed._id),
      orderNumber: claimed.orderNumber,
      paymentMethod: claimed.paymentMethod,
      paymentStatus: claimed.paymentStatus,
      paymentId: claimed.paymentId,
      subtotal: claimed.subtotal,
      shippingCost: claimed.shippingCost,
      tax: claimed.tax,
      discount: claimed.discount,
      total: claimed.total,
      currency: claimed.currency || settings.general?.defaultCurrency,
      channel: claimed.channel || "online",
      createdAt: claimed.createdAt,
    }).catch((err) =>
      console.error(
        `Failed to record the charge for delivered COD order ${claimed.orderNumber}:`,
        err,
      ),
    );
    // An advance order's charge row went through at the advance, so the charge
    // above only resized it: the sale the doors just completed is posted here.
    if (isCodAdvanceOrder(claimed)) {
      const { postOrderPaidSafely } = await import("@/lib/finance/post-events");
      postOrderPaidSafely(claimed._id);
    }


    const { refreshCustomerStatsForOrder } = await import(
      "@/lib/customers/customer"
    );
    const { onOrderPaid } = await import("@/lib/rewards/order-rewards");
    // Both are gated on the order being paid, so until now a COD shopper
    // earned no points and their lifetime spend never counted the sale.
    await onOrderPaid(String(claimed._id)).catch((err) =>
      console.error("Failed to award loyalty points on COD delivery:", err),
    );
    await refreshCustomerStatsForOrder(claimed).catch((err) =>
      console.error("Failed to refresh customer stats on COD delivery:", err),
    );

    // Money already given back before the doors finished — a parcel called off
    // on the road, the part of a parcel a courier did not collect: the order is
    // paid and partly refunded, not paid in full. After the rewards above,
    // which follow the order becoming paid.
    if (Number(claimed.refundedTotal || 0) > 0) {
      await Order.updateOne(
        { _id: claimed._id, paymentStatus: PAYMENT_STATUS.PAID },
        { $set: { paymentStatus: PAYMENT_STATUS.PARTIALLY_REFUNDED } },
      ).catch((err) => console.error("Failed to mark a delivered COD order partly refunded:", err));
    }
    // What a courier did not collect was recorded as a refund before this
    // parcel's sale was on the books; now that it is, the refund is booked.
    await postUncollectedAtDoorRefunds(claimed._id);
    // The store credit promised for paying the advance online.
    if (isCodAdvanceOrder(claimed)) {
      const { grantCodAdvanceIncentive } = await import("@/lib/orders/cod-advance-incentive");
      await grantCodAdvanceIncentive(claimed._id);
    }

    return true;
  } catch (error) {
    console.error(
      `Failed to settle cash on delivery for order ${String(orderId)}:`,
      error,
    );
    return false;
  }
}
