import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import type { AuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { quantizeToCurrency } from "@/lib/intl/money";
import { liveCarrierShipmentFilter } from "@/lib/orders/delivery-attestation";
import { refundCancelledPreorder } from "@/lib/orders/preorder-cancel-refund";
import { PaymentTransaction } from "@/models/payment-transaction.model";
import { DeliveryJob, DELIVERY_JOB_STATUS } from "@/models/delivery-job.model";
import { Order } from "@/models/order.model";
import { Shipment } from "@/models/shipment.model";
import { clearTipHeldFlag } from "./tip-flag";
import { heldTipOf } from "./tip-rules";

/**
 * Online rider tips (module spec §10), giving one back: when a parcel is
 * called off or goes with a courier its tip returns to the customer as a
 * refund of its own. The rules are in `tip-rules.ts`, the checkout's part in
 * `tip-checkout.ts`; paying the tip to the rider is the delivery's own
 * transaction (`deliverJob`).
 */

/** A claim on a tip being given back that this old is taken to have been abandoned. */
const CLAIM_STALE_MS = 30 * 60_000;

/** The orders whose money has arrived: only those have a tip to give back. */
const COLLECTED_PAYMENT_STATUSES = [
  PAYMENT_STATUS.PAID,
  PAYMENT_STATUS.PARTIALLY_PAID,
  PAYMENT_STATUS.PARTIALLY_REFUNDED,
];

export interface TipRefundOutcome {
  refunded: boolean;
  amount?: number;
  currency?: string;
  /** Why nothing was given back, or what is left for someone to do. */
  reason?: string;
  failed?: boolean;
  pending?: boolean;
  gatewayCalled?: boolean;
}

interface TippedSubOrder {
  _id?: unknown;
  status?: string;
  tip?: number | null;
  tipPaidAt?: Date | null;
  tipRefundedAt?: Date | null;
  tipRefundClaimedAt?: Date | null;
}

/**
 * Give one consignment's tip back to the customer, as a refund of its own — the
 * "Rider tip" line (module spec §10) — unless the rider already has it.
 *
 * Claimed on the consignment first, so a cancellation and the sweep, or two
 * sweeps, cannot both send it; and the delivery claims the other way round
 * (`tipPaidAt`), so a tip is either the rider's or the customer's, never both.
 */
export async function refundRiderTip(params: {
  orderId: string;
  subOrderId: string;
  reason: string;
  actor?: string;
  createdBy?: string;
  auditContext?: AuditContext;
  reportFailure?: boolean;
}): Promise<TipRefundOutcome> {
  await connectDB();
  const order = await Order.findById(params.orderId)
    .select("currency subOrders._id subOrders.tip subOrders.tipPaidAt subOrders.tipRefundedAt")
    .lean<{ _id: unknown; currency?: string; subOrders?: TippedSubOrder[] } | null>();
  const sub = order?.subOrders?.find((candidate) => String(candidate?._id) === String(params.subOrderId));
  const currency = String(order?.currency || "").toUpperCase() || "USD";
  const tip = quantizeToCurrency(Math.max(0, Number(sub?.tip) || 0), currency);
  if (!order || !sub || !(tip > 0)) return { refunded: false, reason: "There is no tip on this consignment." };
  if (sub.tipPaidAt) return { refunded: false, reason: "The tip was already paid to the rider." };
  if (sub.tipRefundedAt) return { refunded: false, reason: "The tip was already given back." };

  const claimedAt = new Date();
  const claim = await Order.updateOne(
    {
      _id: order._id,
      subOrders: {
        $elemMatch: {
          _id: sub._id,
          tip: { $gt: 0 },
          tipPaidAt: { $exists: false },
          tipRefundedAt: { $exists: false },
          $or: [
            { tipRefundClaimedAt: { $exists: false } },
            { tipRefundClaimedAt: { $lt: new Date(claimedAt.getTime() - CLAIM_STALE_MS) } },
          ],
        },
      },
    },
    { $set: { "subOrders.$.tipRefundClaimedAt": claimedAt } },
  );
  if (!claim.modifiedCount) return { refunded: false, reason: "The tip is already being given back." };

  const stamp = (set: Record<string, unknown> | null, unset: Record<string, unknown>) =>
    Order.updateOne(
      { _id: order._id, "subOrders._id": sub._id },
      { ...(set ? { $set: set } : {}), $unset: unset },
    );
  const release = () =>
    stamp(null, { "subOrders.$.tipRefundClaimedAt": "" }).catch((error) =>
      console.error("Failed to release a rider tip refund claim:", error),
    );
  const settled = () =>
    stamp({ "subOrders.$.tipRefundedAt": new Date() }, { "subOrders.$.tipRefundClaimedAt": "" })
      .then(() => clearTipHeldFlag(order._id))
      .catch((error) => console.error("Failed to mark a rider tip as given back:", error));

  // A claim left by a request that died after the refund was written: the money
  // is already back, and sending it again would be the customer's gain only.
  const written = await PaymentTransaction.exists({
    orderId: order._id,
    type: "refund",
    status: "succeeded",
    "metadata.riderTip.subOrderId": String(sub._id),
  });
  if (written) {
    await settled();
    return { refunded: false, reason: "The tip was already given back." };
  }
  if (await PaymentTransaction.exists({ orderId: order._id, type: "refund", status: "pending", "metadata.riderTip.subOrderId": String(sub._id) })) {
    return { refunded: false, pending: true, amount: tip, currency, reason: "The payment provider is still processing the tip refund" };
  }

  const outcome = await refundCancelledPreorder({
    orderId: String(order._id),
    reason: `Rider tip — ${params.reason}`,
    actor: params.actor,
    createdBy: params.createdBy,
    auditContext: params.auditContext,
    reportFailure: params.reportFailure,
    collected: tip,
    riderTip: { subOrderId: String(sub._id) },
    // One tip, one refund: a replay of this call finds the first at the gateway.
    idempotencyKey: `rider-tip:${String(order._id)}:${String(sub._id)}`,
  });

  if (outcome.pending) return { ...outcome, currency: outcome.currency ?? currency };
  if (outcome.refunded) {
    await settled();
    return {
      refunded: true,
      amount: outcome.amount,
      currency: outcome.currency ?? currency,
      gatewayCalled: outcome.gatewayCalled,
      ...(outcome.failed ? { failed: true, reason: outcome.reason } : {}),
    };
  }
  // The gateway never said whether it sent it: the claim stays, so nothing
  // sends it a second time ahead of the gateway's own report.
  if (outcome.outcomeUnknown) {
    return { refunded: false, failed: true, amount: tip, currency, reason: outcome.reason };
  }
  // Other refunds on the order already took the room the tip needed: it has
  // gone back to the customer in them.
  if (outcome.reason === "Already refunded") {
    await settled();
    return { refunded: false, reason: "The order's refunds already cover the tip." };
  }
  await release();
  if (outcome.failed) return { refunded: false, failed: true, amount: tip, currency, reason: outcome.reason };
  return { refunded: false, reason: outcome.reason };
}

/**
 * Give back the tips held by consignments that were called off: those named
 * (`subOrderIds`, the consignments a change just cancelled) or, when the whole
 * order is cancelled, every one. Null when there was nothing held to give back.
 */
export async function refundHeldTips(params: {
  orderId: string;
  subOrderIds?: ReadonlyArray<unknown>;
  reason: string;
  actor?: string;
  createdBy?: string;
  auditContext?: AuditContext;
  reportFailure?: boolean;
}): Promise<TipRefundOutcome | null> {
  await connectDB();
  const order = await Order.findById(params.orderId)
    .select("status currency subOrders._id subOrders.status subOrders.tip subOrders.tipPaidAt subOrders.tipRefundedAt")
    .lean<{ status?: string; currency?: string; subOrders?: TippedSubOrder[] } | null>();
  if (!order) return null;
  const named = params.subOrderIds?.length ? new Set(params.subOrderIds.map(String)) : null;
  const wholeOrderGone = order.status === ORDER_STATUS.CANCELLED;
  const targets = (order.subOrders || []).filter(
    (sub): sub is TippedSubOrder =>
      Boolean(sub) &&
      heldTipOf(sub) > 0 &&
      (wholeOrderGone || (sub.status === ORDER_STATUS.CANCELLED && (!named || named.has(String(sub._id))))),
  );
  if (targets.length === 0) return null;

  const currency = String(order.currency || "").toUpperCase() || "USD";
  let amount = 0;
  let refunded = false;
  let failed = false;
  let pending = false;
  let gatewayCalled: boolean | undefined;
  let reason: string | undefined;
  for (const sub of targets) {
    const outcome = await refundRiderTip({
      orderId: params.orderId,
      subOrderId: String(sub._id),
      reason: params.reason,
      actor: params.actor,
      createdBy: params.createdBy,
      auditContext: params.auditContext,
      reportFailure: params.reportFailure,
    });
    if (outcome.refunded) {
      refunded = true;
      amount += outcome.amount ?? 0;
      gatewayCalled = outcome.gatewayCalled === false ? false : gatewayCalled ?? outcome.gatewayCalled;
    }
    if (outcome.failed) failed = true;
    if (outcome.pending) { pending = true; amount += outcome.amount ?? 0; }
    if (outcome.reason && (!outcome.refunded || outcome.failed)) reason ??= outcome.reason;
  }
  return {
    refunded,
    currency,
    ...(refunded || pending ? { amount: quantizeToCurrency(amount, currency) } : {}),
    ...(pending ? { pending: true } : {}),
    ...(gatewayCalled !== undefined ? { gatewayCalled } : {}),
    ...(failed ? { failed: true } : {}),
    ...(reason ? { reason } : {}),
  };
}

/**
 * The sweep behind the cancellation hook (module spec §10): a held tip whose
 * parcel will not be carried by a store rider goes back to the customer. Three
 * ways that happens, none of which passes through a refund path of its own:
 * the parcel was cancelled by a route that does not refund, a carrier label was
 * bought for it, or it was delivered by someone other than a rider. A parcel a
 * rider has picked up, or delivered, keeps its tip for them.
 *
 * Reads only the orders marked `tipHeld`, so it costs nothing on a store without
 * tips, and quietly: the cancellation that first tried it already told the
 * admins if the money could not go back.
 */
export async function refundUndeliveredTips(
  limit = 200,
): Promise<{ checked: number; refunded: number; failed: number }> {
  await connectDB();
  const orders = await Order.find({
    tipHeld: true,
    paymentStatus: { $in: COLLECTED_PAYMENT_STATUSES },
  })
    .select("status subOrders._id subOrders.status subOrders.tip subOrders.tipPaidAt subOrders.tipRefundedAt subOrders.tipRefundClaimedAt")
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean<Array<{ _id: unknown; status?: string; subOrders?: TippedSubOrder[] }>>();
  if (orders.length === 0) return { checked: 0, refunded: 0, failed: 0 };

  const orderIds = orders.map((order) => order._id);
  const [riderHeld, carrierHeld] = await Promise.all([
    DeliveryJob.find({
      orderId: { $in: orderIds },
      status: {
        $in: [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT, DELIVERY_JOB_STATUS.DELIVERED],
      },
    })
      .select("subOrderId")
      .lean<Array<{ subOrderId: unknown }>>(),
    Shipment.find({ ...liveCarrierShipmentFilter({ orderId: { $in: orderIds }, subOrderId: { $exists: true } }) })
      .select("subOrderId")
      .lean<Array<{ subOrderId: unknown }>>(),
  ]);
  const withRider = new Set(riderHeld.map((job) => String(job.subOrderId)));
  const withCourier = new Set(carrierHeld.map((shipment) => String(shipment.subOrderId)));
  const staleBefore = Date.now() - CLAIM_STALE_MS;

  let checked = 0;
  let refunded = 0;
  let failed = 0;
  for (const order of orders) {
    for (const sub of order.subOrders || []) {
      if (!sub || !(heldTipOf(sub) > 0)) continue;
      if (sub.tipRefundClaimedAt && new Date(sub.tipRefundClaimedAt).getTime() > staleBefore) continue;
      const id = String(sub._id);
      const cancelled = order.status === ORDER_STATUS.CANCELLED || sub.status === ORDER_STATUS.CANCELLED;
      if (!cancelled && withRider.has(id)) continue;
      const reason = cancelled
        ? "the parcel was cancelled"
        : withCourier.has(id)
          ? "the parcel went with a courier"
          : sub.status === ORDER_STATUS.DELIVERED
            ? "the parcel was delivered without a store rider"
            : null;
      if (!reason) continue;

      checked += 1;
      const outcome = await refundRiderTip({
        orderId: String(order._id),
        subOrderId: id,
        reason,
        reportFailure: false,
      }).catch((error: unknown) => {
        console.error("Failed to give back a rider tip", order._id, error);
        return { refunded: false, failed: true } as TipRefundOutcome;
      });
      if (outcome.refunded) refunded += 1;
      else if (outcome.failed) failed += 1;
    }
  }
  return { checked, refunded, failed };
}
