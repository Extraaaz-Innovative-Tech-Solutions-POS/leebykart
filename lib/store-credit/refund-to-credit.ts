import "server-only";

import { Types } from "mongoose";
import { LoyaltyTransaction, Order, PaymentTransaction, User } from "@/models";
import { StoreCreditTransaction } from "@/models/store-credit.model";
import { ValidationError } from "@/lib/api/errors";
import { createRefundTransaction } from "@/lib/payments/payment-transactions";
import { scaleRefundAllocation, type RefundAllocationShare } from "@/lib/returns/refund-allocation";
import { issueStoreCredit } from "@/lib/store-credit/store-credit";
import { loyaltyRestoreShare, type OrderStoreCredit } from "@/lib/store-credit/order-credit";
import { resolveRefundPayer } from "@/lib/returns/refund-settlement";
import { quantizeToCurrency } from "@/lib/intl/money";
import { afterFinanceCommit, financeQuery, financeSession, financeTransaction } from "@/lib/finance/transaction";

/**
 * Refunding to store credit (R8): the part of a refund the store gives as
 * credit instead of sending back.
 *
 * The sale is reversed exactly as any refund reverses it — same split across
 * sellers, same commission back — so a seller cannot tell a refund to credit
 * from one to the card. The difference is where it goes: nothing leaves a
 * cash account, and the shopper is owed it as credit (`store_credit_payable`,
 * see `refundPostings`). The refund row says so (`metadata.storeCredit`).
 *
 * The credit an order was paid with goes back before any card money does, and
 * the part loyalty points paid goes back as points, not as credit: the refund
 * row then also says how much of it was points (`metadata.loyaltyAmount`), which
 * the ledger books against promotions rather than credit owed.
 */

type OrderLike = Parameters<typeof createRefundTransaction>[0]["order"] & {
  customerId?: unknown;
};

/** Why a refund cannot go to store credit, or null when it can. */
export async function storeCreditRefundProblem(params: {
  order: { customerId?: unknown; guestEmail?: string | null };
  /** Who holds the money: a seller who took the cash cannot be refunded as credit. */
  refundPayer?: string | null;
}): Promise<string | null> {
  // A populated customer is read for its id.
  const customer = params.order.customerId as { _id?: unknown } | string | null | undefined;
  const customerId = String(
    (customer && typeof customer === "object" && "_id" in customer ? customer._id : customer) || "",
  );
  if (!Types.ObjectId.isValid(customerId)) {
    return "Store credit needs a customer account. This order was placed as a guest, so refund it to the original payment.";
  }
  const account = await User.exists({ _id: customerId });
  if (!account) {
    return "Store credit needs a customer account. This order was placed as a guest, so refund it to the original payment.";
  }
  if (String(params.refundPayer || "") === "vendor") {
    return "The seller collected this order's money, so it can't be refunded as store credit. The seller refunds it.";
  }
  return null;
}

/**
 * `storeCreditRefundProblem` for a whole order: refused where any seller took
 * the cash at their own door. The store's own consignments are the store's,
 * however their cash was collected.
 */
export async function orderStoreCreditRefundProblem(
  order: Parameters<typeof resolveRefundPayer>[0]["order"] & {
    customerId?: unknown;
    guestEmail?: string | null;
  },
): Promise<string | null> {
  const { getDefaultVendorIds } = await import("@/lib/finance/post-events");
  const ownVendorIds = await getDefaultVendorIds().catch(() => new Set<string>());
  const sellerHoldsCash = (order.subOrders || []).some(
    (sub) =>
      Boolean(sub?.vendorId) &&
      !ownVendorIds.has(String(sub?.vendorId)) &&
      resolveRefundPayer({ order, vendorId: sub?.vendorId }) === "vendor",
  );
  return storeCreditRefundProblem({
    order,
    refundPayer: sellerHoldsCash ? "vendor" : "platform",
  });
}

/** The credit lot a refund row's grant is keyed on. */
const grantKey = (rowId: unknown) => `refund:${String(rowId)}`;

/**
 * Take back a refund row whose credit could not be given: marked failed, as a
 * gateway's refused refund is, so the order no longer reads as having given
 * that credit back. Never throws — the caller is already reporting the
 * failure that brought it here, and says nothing of this one except to the
 * admins, who are the only ones who can finish it.
 */
async function voidUngrantedRefundRow(params: {
  rowId: unknown;
  orderId: unknown;
  orderNumber?: string;
  amount: number;
  currency: string;
  why: string;
}): Promise<void> {
  try {
    await PaymentTransaction.findOneAndUpdate(
      { _id: params.rowId, type: "refund", status: "pending" },
      {
        $set: {
          status: "failed",
          "metadata.reversedAt": new Date(),
          "metadata.reversedReason": params.why,
        },
      },
    )
      .select("_id")
      .lean();
  } catch (voidError) {
    console.error("Failed to void a store credit refund whose credit was not given:", voidError);
    await announceUnsettledRefundRow(params, "the record could not be taken back");
  }
}

/** Tell the admins about a refund row nobody could settle: only they can finish it. */
async function announceUnsettledRefundRow(
  params: { rowId: unknown; orderId: unknown; orderNumber?: string; amount: number; currency: string; why: string },
  problem: string,
): Promise<void> {
  const { notifyAdminsPaymentAnomaly } = await import("@/lib/notifications/notifications");
  await notifyAdminsPaymentAnomaly({
    title: "A store credit refund may not have been given",
    message: `A refund of ${params.amount} ${params.currency} on order ${params.orderNumber || String(params.orderId)} was recorded as store credit, but giving the shopper the credit failed (${params.why}) and ${problem}. Check the shopper's store credit for refund row ${String(params.rowId)}: if they were not given it, mark that refund failed by hand, or give the credit.`,
  }).catch((error) => console.error("Failed to announce an unsettled store credit refund:", error));
}

/**
 * Record the store-credit part of a refund: its refund row, and the credit.
 *
 * A pending receipt becomes succeeded in the same commit that returns credit
 * and points and counts them on the order. Failed delivery rolls everything
 * back and retries on a fresh transaction. A receipt whose delivery cannot be
 * completed is marked failed; only completed deliveries reach the ledger.
 */
export async function refundToStoreCredit(params: {
  order: OrderLike;
  amount: number;
  /** The refund's split, for the whole refund; scaled to this part. */
  allocation?: RefundAllocationShare[] | null;
  /** The whole refund this part belongs to, when it was split. */
  wholeAmount?: number;
  /**
   * `order_refund_restore` when it is the credit the order was paid with going
   * back — see `splitRefundCreditFirst`.
   */
  source: "return_refund" | "order_refund" | "order_refund_restore";
  /** The consignments a cancellation's refund belongs to — see `createRefundTransaction`. */
  consignmentIds?: ReadonlyArray<unknown> | null;
  returnId?: unknown;
  expiresAt?: Date | null;
  reason?: string;
  createdBy: string;
  /** More facts for the refund row — the units it paid for. */
  metadata?: Record<string, unknown>;
}): Promise<{
  refundTransactionId: string;
  /** The credit lot given; empty when the whole refund went back as points. */
  lotId: string;
  /** How much of the refund was given as credit. */
  creditAmount: number;
  /** What went back as points, and how many points that was. */
  loyalty: { points: number; amount: number };
}> {
  const currency = String(params.order.currency || "USD").toUpperCase();
  const amount = quantizeToCurrency(Math.max(0, Number(params.amount) || 0), currency);
  if (!(amount > 0)) throw new ValidationError("Store credit must be more than 0");
  const customer = params.order.customerId as { _id?: unknown } | string | null | undefined;
  const customerId = String(
    (customer && typeof customer === "object" && "_id" in customer ? customer._id : customer) || "",
  );
  if (!Types.ObjectId.isValid(customerId)) {
    throw new ValidationError("Store credit needs a customer account");
  }
  const allocation =
    params.allocation && params.wholeAmount && params.wholeAmount > amount
      ? scaleRefundAllocation(params.allocation, amount, currency)
      : params.allocation ?? null;

  // The credit the order was paid with going back: what points paid goes back
  // as points. Worked out before the row is written, because the row records it.
  let loyalty = { points: 0, amount: 0 };
  if (params.source === "order_refund_restore") {
    const paid = await Order.findById(params.order._id)
      .select("storeCredit")
      .lean<{ storeCredit?: OrderStoreCredit } | null>();
    loyalty = loyaltyRestoreShare(paid, amount);
  }
  const creditAmount = quantizeToCurrency(amount - loyalty.amount, currency);

  const row = await createRefundTransaction({
    order: params.order,
    amount,
    reason: params.reason || "Refunded as store credit",
    createdBy: params.createdBy,
    gatewayCalled: false,
    allocation,
    // Nothing to send: it is on the shopper's account the moment it is given.
    settlement: "not_required",
    notifySettlement: false,
    postToLedger: false,
    status: "pending",
    source: "store-credit-refund",
    metadata: {
      ...(params.metadata || {}),
      storeCredit: true,
      ...(loyalty.amount > 0
        ? { loyaltyAmount: loyalty.amount, loyaltyPoints: loyalty.points }
        : {}),
    },
    consignmentIds: params.consignmentIds,
  });
  if (!row) throw new ValidationError("The store credit refund could not be recorded");

  const key = grantKey(row._id);
  const restoreKey = `redeem-restore:${String(row._id)}`;
  let lot: { _id: unknown } | null = null;
  let pointsBack = { points: 0, amount: 0 };
  const alreadyDelivered = async () => {
    const credit = creditAmount > 0
      ? await financeQuery(StoreCreditTransaction.findOne({ idempotencyKey: key }))
          .select("_id").lean<{ _id: unknown } | null>()
      : null;
    const points = loyalty.amount > 0
      ? await financeQuery(LoyaltyTransaction.findOne({ idempotencyKey: restoreKey }))
          .select("points").lean<{ points: number } | null>()
      : null;
    return {
      credit,
      complete: (creditAmount <= 0 || Boolean(credit)) &&
        (loyalty.amount <= 0 || points?.points === loyalty.points),
    };
  };
  try {
    const delivered = await retryCreditDelivery(() =>
      financeTransaction("store-credit:refund-delivery", async () => {
        const receipt = await financeQuery(PaymentTransaction.findById(row._id))
          .select("status").lean<{ status: string } | null>();
        // The commit succeeded but its reply was lost. Recover the whole
        // delivery, including its order counter, rather than count it twice.
        if (receipt?.status === "succeeded") {
          const prior = await alreadyDelivered();
          if (!prior.complete) throw new Error("The recorded credit refund has an incomplete delivery");
          return { lot: prior.credit, pointsBack: { ...loyalty } };
        }
        if (receipt?.status !== "pending") {
          throw new ValidationError("This credit refund is no longer pending");
        }
        const given = creditAmount > 0 ? await issueStoreCredit({
          customerId,
          currency,
          amount: creditAmount,
          expiresAt: params.expiresAt ?? null,
          source: params.source,
          orderId: String(params.order._id),
          returnId: params.returnId ? String(params.returnId) : undefined,
          paymentTransactionId: String(row._id),
          note: params.reason,
          createdBy: params.createdBy,
          idempotencyKey: key,
        }) : null;
        let restored = { points: 0, amount: 0 };
        if (loyalty.amount > 0) {
          const { restorePointsForRefund } = await import("@/lib/loyalty/redemption");
          restored = await restorePointsForRefund({
            orderId: String(params.order._id), amount: loyalty.amount, refundKey: String(row._id),
          });
          if (restored.points !== loyalty.points || Math.abs(restored.amount - loyalty.amount) > 1e-9) {
            throw new ValidationError("The refundable points changed. Try the refund again");
          }
        }
        await financeQuery(Order.updateOne(
          { _id: params.order._id }, { $inc: { "storeCredit.refunded": amount } },
        ));
        await financeQuery(PaymentTransaction.updateOne(
          { _id: row._id, status: "pending" }, { $set: { status: "succeeded" } },
        ));
        return { lot: given, pointsBack: restored };
      }),
    );
    lot = delivered.lot;
    pointsBack = delivered.pointsBack;
  } catch (error) {
    // An enclosing transaction belongs to the caller; it must abort before
    // any recovery reads can judge what was actually committed.
    if (financeSession()) throw error;
    const unsettled = {
      rowId: row._id, orderId: params.order._id, orderNumber: params.order.orderNumber,
      amount, currency, why: error instanceof Error ? error.message : "The credit could not be given",
    };
    try {
      const receipt = await PaymentTransaction.findById(row._id).select("status").lean<{ status: string } | null>();
      const prior = await alreadyDelivered();
      if (receipt?.status === "succeeded" && prior.complete) {
        lot = prior.credit;
        pointsBack = { ...loyalty };
      } else if (receipt?.status === "pending" && !prior.credit &&
        !(await LoyaltyTransaction.exists({ idempotencyKey: restoreKey }))) {
        // The failed transaction returned every wallet and order write. Only
        // its pending receipt remains; mark it failed so it can be tried anew.
        await voidUngrantedRefundRow(unsettled);
        throw error;
      } else {
        await announceUnsettledRefundRow(unsettled, "the complete wallet delivery could not be verified");
        throw error;
      }
    } catch (recoveryError) {
      if (recoveryError === error) throw error;
      await announceUnsettledRefundRow(unsettled, "it could not be checked whether the credit was given");
      throw error;
    }
  }

  const post = async () => {
    const { postRefundSafely } = await import("@/lib/finance/post-events");
    postRefundSafely({ orderId: params.order._id, amount, refundId: row._id });
  };
  if (!afterFinanceCommit(post) && !financeSession()) await post();
  return {
    refundTransactionId: String(row._id),
    lotId: lot ? String(lot._id) : "",
    creditAmount,
    loyalty: pointsBack,
  };
}

/** Retry the entire wallet delivery on a fresh transaction after a failure. */
async function retryCreditDelivery<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      // A caller-owned transaction must be allowed to abort. Retrying its
      // failed session cannot recover it; its owner decides the next attempt.
      if (financeSession() || error instanceof ValidationError || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}
