import "server-only";

import { Order, Shipment, Vendor } from "@/models";
import { ORDER_STATUS } from "@/config/app.config";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { audit, type AuditContext } from "@/lib/audit";
import { auditOrderCancelled, auditOrderStatus } from "@/lib/orders/audit-order";
import {
  ORDER_ACTION_REASONS,
  OrderActionRefusedError,
} from "@/lib/orders/order-actions";
import { deriveOrderStatusFromSubOrders } from "@/lib/orders/order-status-apply";
import {
  ORDER_STATUS_RANK,
  getOrderStatusTimestampUpdates,
} from "@/lib/orders/order-status-workflow";
import {
  canResolveReturnToSender,
  isReturnToSenderOpen,
  type ReturnToSenderOutcome,
  type ReturnToSenderReporter,
} from "@/lib/orders/return-to-sender-rules";
import type { IOrder, SubOrder, SubOrderReturnToSender } from "@/types";
import { codAdvanceShareOf, isCodAdvanceOrder } from "@/lib/payments/cod-advance";
import { quantizeToCurrency } from "@/lib/intl/money";
import { DELIVERY_ATTESTED_BY } from "@/lib/orders/delivery-attestation";

/**
 * A parcel that went out and came back undelivered — "return to origin".
 *
 * Two steps, because the carrier's word is not the parcel: tracking (or staff)
 * REPORTS that it is coming back, which only marks the consignment and tells
 * the admins; staff then RESOLVE it once it is in their hands, either sending
 * it again or calling the consignment off. Calling it off is the only path on
 * which a dispatched consignment's goods go back on the shelf — they are back
 * — and its money goes back to the shopper: for a cash-on-delivery order sold
 * with an advance, its slice of the advance (lib/payments/cod-advance.ts),
 * through the cancellation refund every other consignment uses.
 */

type ReportParams = {
  orderId: unknown;
  subOrderId: unknown;
  reportedBy: ReturnToSenderReporter;
  /** The carrier's own words, when tracking reported it. */
  carrierStatus?: string;
};

/**
 * Mark a consignment as coming back. Once: a second report — every tracking
 * sync repeats the status — changes nothing and tells nobody again. Only a
 * parcel still `shipped`: a delivered or called-off one has its own story.
 */
export async function reportReturnToSender(params: ReportParams): Promise<boolean> {
  const order = await Order.findById(params.orderId)
    .select("orderNumber subOrders._id subOrders.status subOrders.carrier subOrders.trackingNumber subOrders.returnToSender")
    .lean<Pick<IOrder, "_id" | "orderNumber" | "subOrders"> | null>();
  const sub = order?.subOrders?.find((entry) => String(entry._id) === String(params.subOrderId));
  if (!order || !sub || sub.status !== ORDER_STATUS.SHIPPED || isReturnToSenderOpen(sub)) {
    return false;
  }
  // A record from an earlier trip (sent again since) is replaced, and only it.
  const earlier = sub.returnToSender?.resolvedAt;
  const carrierStatus = params.carrierStatus?.trim().slice(0, 200) || undefined;
  const reported: SubOrderReturnToSender = {
    reportedAt: new Date(),
    reportedBy: params.reportedBy,
    ...(carrierStatus ? { carrierStatus } : {}),
    ...(sub.carrier ? { carrier: sub.carrier } : {}),
    ...(sub.trackingNumber ? { trackingNumber: sub.trackingNumber } : {}),
  };
  const marked = await Order.updateOne(
    { _id: order._id },
    { $set: { "subOrders.$[so].returnToSender": reported } },
    {
      arrayFilters: [
        {
          "so._id": sub._id,
          "so.status": ORDER_STATUS.SHIPPED,
          ...(earlier
            ? { "so.returnToSender.resolvedAt": earlier }
            : { "so.returnToSender": { $exists: false } }),
        },
      ],
    },
  );
  if (marked.modifiedCount === 0) return false;

  if (params.reportedBy === "carrier") {
    const { notifyAdminsReturnToSender } = await import("@/lib/notifications/notifications");
    await notifyAdminsReturnToSender({
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      subOrderId: String(sub._id),
      carrierStatus,
    });
  }
  return true;
}

export interface ReturnToSenderResolution {
  orderStatus: string;
  refund?: {
    refunded: boolean;
    amount?: number;
    currency?: string;
    reason?: string;
    gatewayCalled?: boolean;
    failed?: boolean;
  };
  /** The return shipping kept from the refund, when any was. */
  kept?: number;
  /** Partly delivered: what the courier did not collect, recorded as a refund that moved no money. */
  uncollected?: number;
}

/**
 * The parcel is back: send it again, or call the consignment off.
 *
 * Refused for anything but a parcel out for delivery, for one a store rider is
 * still carrying (the rider's return has its own steps), and for one already
 * resolved. Guarded on the consignment still reading as it did, so a delivery
 * that lands in the meantime wins.
 */
export async function resolveReturnToSender(params: {
  orderId: string;
  subOrderId: string;
  outcome: ReturnToSenderOutcome;
  reason: string;
  actorUserId: string;
  actorLabel?: string;
  auditContext: AuditContext;
  /** Limits which orders this actor may reach (scoped staff). */
  scopeFilter?: Record<string, unknown>;
  /** Keep the return shipping from the refund, where it may be kept; the default otherwise. */
  keepReturnShipping?: boolean;
  /** Partly delivered: the cash the courier collected for the part the customer kept. */
  collected?: number;
}): Promise<ReturnToSenderResolution> {
  const reason = params.reason.trim();
  if (!reason) throw new ValidationError("Say what happened to the parcel");

  const order = await Order.findOne({ ...(params.scopeFilter || {}), _id: params.orderId }).lean<IOrder | null>();
  if (!order) throw new NotFoundError("Order");
  const sub = (order.subOrders || []).find((entry) => String(entry._id) === params.subOrderId);
  if (!sub) throw new NotFoundError("Consignment");

  if (!canResolveReturnToSender(sub)) {
    throw new OrderActionRefusedError(
      ORDER_ACTION_REASONS.transitionNotAllowed,
      sub.status === ORDER_STATUS.DELIVERED
        ? "This parcel was delivered. Handle it as a customer return instead."
        : "Only a parcel that is out for delivery can come back to the store.",
    );
  }
  const { riderHeldSubOrderIds } = await import("@/lib/delivery/custody");
  if ((await riderHeldSubOrderIds(order._id)).has(String(sub._id))) {
    throw new OrderActionRefusedError(
      ORDER_ACTION_REASONS.transitionNotAllowed,
      "A store rider is carrying this parcel. Bring it back through the rider's delivery job instead.",
    );
  }

  const now = new Date();
  // This trip's report, if there was one; a record from an earlier trip is history.
  const report = isReturnToSenderOpen(sub) ? sub.returnToSender : undefined;
  const resolved: SubOrderReturnToSender = {
    reportedAt: report?.reportedAt ?? now,
    reportedBy: report?.reportedBy ?? "staff",
    ...(report?.carrierStatus ? { carrierStatus: report.carrierStatus } : {}),
    ...(report?.carrier || sub.carrier ? { carrier: report?.carrier || sub.carrier } : {}),
    ...(report?.trackingNumber || sub.trackingNumber
      ? { trackingNumber: report?.trackingNumber || sub.trackingNumber }
      : {}),
    outcome: params.outcome,
    resolvedAt: now,
    resolvedBy: params.actorLabel || params.actorUserId,
    reason,
  };

  if (params.outcome === "partial") {
    return settlePartlyDeliveredParcel({
      order,
      sub,
      resolved,
      reason,
      collected: params.collected,
      actorUserId: params.actorUserId,
      auditContext: params.auditContext,
    });
  }
  return params.outcome === "reship"
    ? reshipReturnedParcel({ order, sub, resolved, reason, auditContext: params.auditContext })
    : cancelReturnedParcel({
        order,
        sub,
        resolved,
        reason,
        actorUserId: params.actorUserId,
        actorLabel: params.actorLabel,
        auditContext: params.auditContext,
        keepReturnShipping: params.keepReturnShipping,
      });
}

/** Write the consignment's new state, only over the state it was read in. */
async function claimConsignment(params: {
  orderId: unknown;
  subOrderId: unknown;
  set: Record<string, unknown>;
  unset?: Record<string, "">;
}) {
  const moved = await Order.updateOne(
    { _id: params.orderId },
    { $set: params.set, ...(params.unset ? { $unset: params.unset } : {}) },
    {
      // Still out: a delivery, a cancellation or another resolve that landed
      // first has moved it off `shipped`.
      arrayFilters: [{ "so._id": params.subOrderId, "so.status": ORDER_STATUS.SHIPPED }],
    },
  );
  if (moved.modifiedCount === 0) {
    throw new ConflictError("This parcel changed while you were looking at it. Refresh and try again.");
  }
}

/** The order's own status, recomputed from its consignments after one of them moved. */
async function rollOrderStatus(orderId: unknown): Promise<{ from: string; to: string; orderNumber: string }> {
  const order = await Order.findById(orderId)
    .select("status orderNumber subOrders.status")
    .lean<{ status?: string; orderNumber?: string; subOrders?: Array<{ status?: string }> } | null>();
  const from = String(order?.status || "");
  const implied = deriveOrderStatusFromSubOrders(order?.subOrders);
  if (!order || !implied || implied === from) {
    return { from, to: from, orderNumber: order?.orderNumber || "" };
  }
  // Every consignment called off ends the order. Otherwise only ever down: a
  // parcel that came back cannot make the order further along than it was.
  const lower =
    implied === ORDER_STATUS.CANCELLED ||
    (ORDER_STATUS_RANK[implied] ?? 0) < (ORDER_STATUS_RANK[from] ?? 0);
  if (!lower) return { from, to: from, orderNumber: order.orderNumber || "" };
  const written = await Order.updateOne(
    { _id: orderId, status: from },
    {
      $set: { status: implied, ...getOrderStatusTimestampUpdates(implied) },
      ...(implied === ORDER_STATUS.CANCELLED ? {} : { $unset: { shippedAt: "" } }),
    },
  );
  return {
    from,
    to: written.modifiedCount > 0 ? implied : from,
    orderNumber: order.orderNumber || "",
  };
}

/** The store's currency, for an order written before it carried one. */
async function orderCurrencyOf(order: Pick<IOrder, "currency">): Promise<string> {
  if (order.currency) return String(order.currency).toUpperCase();
  const { getSettings } = await import("@/models/settings.model");
  return String((await getSettings()).general?.defaultCurrency || "USD").toUpperCase();
}

/** What this parcel's courier was to collect at the door; 0 when nothing. */
async function doorDueOf(order: IOrder, sub: SubOrder): Promise<number> {
  const { cashOnDeliveryDue } = await import("@/lib/shipping/carriers/build-request");
  return cashOnDeliveryDue(order, sub, await orderCurrencyOf(order))?.amount ?? 0;
}

/**
 * The courier says the customer kept only part of a cash parcel and paid for
 * that part (Steadfast's `partial_delivered`). The parcel is delivered — the
 * door's cash is settled as for any delivery once the order is — and what the
 * courier did not collect is recorded as a refund of this parcel that moved no
 * money: the sale, the seller's payout and the ledger all come down by it,
 * and nobody is asked to send anything. Whatever came back is restocked by
 * hand, item by item, since the courier does not say which.
 */
async function settlePartlyDeliveredParcel(params: {
  order: IOrder;
  sub: SubOrder;
  resolved: SubOrderReturnToSender;
  reason: string;
  collected?: number;
  actorUserId: string;
  auditContext: AuditContext;
}): Promise<ReturnToSenderResolution> {
  const { order, sub } = params;
  const currency = await orderCurrencyOf(order);
  const due = await doorDueOf(order, sub);
  if (!(due > 0)) {
    throw new ValidationError(
      "This parcel has no cash to collect at the door, so it cannot be partly paid for there.",
    );
  }
  const raw = Number(params.collected);
  if (!Number.isFinite(raw) || raw < 0) {
    throw new ValidationError({ collected: ["Enter the cash the courier collected."] });
  }
  const collected = quantizeToCurrency(raw, currency);
  if (!(collected < due)) {
    throw new ValidationError({
      collected: [
        `Enter less than the ${due.toFixed(2)} ${currency} the courier was to collect. For all of it, mark the parcel delivered.`,
      ],
    });
  }
  const uncollected = quantizeToCurrency(due - collected, currency);
  const now = new Date();

  await claimConsignment({
    orderId: order._id,
    subOrderId: sub._id,
    set: {
      "subOrders.$[so].status": ORDER_STATUS.DELIVERED,
      "subOrders.$[so].deliveredAt": now,
      "subOrders.$[so].deliveryAttestedBy": DELIVERY_ATTESTED_BY.ADMIN,
      "subOrders.$[so].returnToSender": { ...params.resolved, collected, uncollected },
    },
  });

  // Up, this time: the parcel was delivered, so the order may be too.
  const fresh = await Order.findById(order._id)
    .select("status subOrders.status")
    .lean<{ status?: string; subOrders?: Array<{ status?: string }> } | null>();
  const from = String(fresh?.status || order.status || "");
  const implied = deriveOrderStatusFromSubOrders(fresh?.subOrders);
  let to = from;
  if (implied && implied !== from && (ORDER_STATUS_RANK[implied] ?? 0) > (ORDER_STATUS_RANK[from] ?? 0)) {
    const written = await Order.updateOne(
      { _id: order._id, status: from },
      { $set: { status: implied, ...getOrderStatusTimestampUpdates(implied) } },
    );
    if (written.modifiedCount > 0) to = implied;
  }

  // What the courier did not collect: never asked for, so given back as a
  // refund nobody sends. Reserved under the order's ceiling like every refund.
  const reserved = await Order.updateOne(
    {
      _id: order._id,
      $expr: {
        $lte: [{ $add: [{ $ifNull: ["$refundedTotal", 0] }, uncollected] }, { $add: ["$total", 0.01] }],
      },
    },
    { $inc: { refundedTotal: uncollected } },
  );
  if (reserved.modifiedCount > 0) {
    const { createRefundTransaction } = await import("@/lib/payments/payment-transactions");
    await createRefundTransaction({
      order: {
        _id: String(order._id),
        orderNumber: order.orderNumber,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        subtotal: order.subtotal,
        shippingCost: order.shippingCost,
        tax: order.tax,
        discount: order.discount,
        total: order.total,
        currency,
        channel: order.channel || "online",
        createdAt: order.createdAt,
      },
      amount: uncollected,
      reason: `Partly delivered — ${params.reason}. ${uncollected.toFixed(2)} ${currency} was not collected at the door.`,
      createdBy: params.actorUserId,
      gatewayCalled: false,
      settlement: "not_required",
      consignmentIds: [sub._id],
      metadata: { uncollectedAtDoor: true },
      source: "partial-delivery",
    }).catch(async (error: unknown) => {
      console.error("Failed to record the cash a partly delivered parcel did not collect:", error);
      await Order.updateOne({ _id: order._id }, { $inc: { refundedTotal: -uncollected } }).catch(
        (rollback: unknown) => console.error("Failed to give back a refund reservation:", rollback),
      );
    });
  }

  // The last parcel delivered is the collection, as on any delivery.
  if (to === ORDER_STATUS.DELIVERED) {
    const { settleCodOnDelivery } = await import("@/lib/orders/cod-collection");
    await settleCodOnDelivery(order._id);
  }
  if (to !== from) {
    const { notifyOrderStatus } = await import("@/lib/notifications/notifications");
    await notifyOrderStatus({ orderId: String(order._id), status: to }).catch((error: unknown) =>
      console.error("Failed to notify about a partly delivered order:", error),
    );
    await auditOrderStatus(params.auditContext, order, {
      from,
      to,
      reason: "a parcel was partly delivered",
    });
  }
  await audit(params.auditContext, {
    action: "STATUS_CHANGE",
    resource: "order",
    resourceId: String(order._id),
    resourceName: order.orderNumber ? `Order #${order.orderNumber}` : undefined,
    changes: {
      before: { consignmentStatus: ORDER_STATUS.SHIPPED },
      after: { consignmentStatus: ORDER_STATUS.DELIVERED },
      fields: ["consignmentStatus"],
      summary: `Partly delivered: the courier collected ${collected.toFixed(2)} of ${due.toFixed(2)} ${currency} — ${params.reason}`,
    },
    metadata: { consignmentId: String(sub._id), collected, uncollected },
  });
  return { orderStatus: to, uncollected };
}

async function reshipReturnedParcel(params: {
  order: IOrder;
  sub: SubOrder;
  resolved: SubOrderReturnToSender;
  reason: string;
  auditContext: AuditContext;
}): Promise<ReturnToSenderResolution> {
  const { order, sub } = params;
  await claimConsignment({
    orderId: order._id,
    subOrderId: sub._id,
    set: {
      "subOrders.$[so].status": ORDER_STATUS.PROCESSING,
      "subOrders.$[so].returnToSender": params.resolved,
    },
    unset: {
      "subOrders.$[so].shippedAt": "",
      "subOrders.$[so].trackingNumber": "",
    },
  });

  // The booking that came back is finished: put it back to a draft so a new
  // one can be bought, under a reference of its own. Its label cost stays on
  // the books — the courier did carry it there and back.
  await Shipment.updateMany(
    { orderId: order._id, subOrderId: sub._id, "purchase.state": "purchased" },
    {
      $set: { status: "draft", "purchase.state": "none", "purchase.attempts": 0 },
      $inc: { bookingSequence: 1 },
      $unset: {
        trackingNumber: "",
        trackingUrl: "",
        labelUrl: "",
        labelFileType: "",
        providerTransactionId: "",
        providerShipmentId: "",
        providerOrderId: "",
        providerRateId: "",
        serviceToken: "",
        rate: "",
        events: "",
        exception: "",
        lastSyncedAt: "",
        "purchase.startedAt": "",
        "purchase.purchasedAt": "",
        "purchase.voidedAt": "",
        "purchase.idempotencyKey": "",
        "purchase.lastError": "",
        "purchase.lastErrorCode": "",
      },
    },
  );

  const status = await rollOrderStatus(order._id);
  await audit(params.auditContext, {
    action: "STATUS_CHANGE",
    resource: "order",
    resourceId: String(order._id),
    resourceName: order.orderNumber ? `Order #${order.orderNumber}` : undefined,
    changes: {
      before: { consignmentStatus: ORDER_STATUS.SHIPPED },
      after: { consignmentStatus: ORDER_STATUS.PROCESSING },
      fields: ["consignmentStatus"],
      summary: `A parcel came back undelivered and will be sent again — ${params.reason}`,
    },
    metadata: {
      consignmentId: String(sub._id),
      ...(params.resolved.trackingNumber ? { returnedTrackingNumber: params.resolved.trackingNumber } : {}),
    },
  });
  return { orderStatus: status.to };
}

async function cancelReturnedParcel(params: {
  order: IOrder;
  sub: SubOrder;
  resolved: SubOrderReturnToSender;
  reason: string;
  actorUserId: string;
  actorLabel?: string;
  auditContext: AuditContext;
  keepReturnShipping?: boolean;
}): Promise<ReturnToSenderResolution> {
  const { order, sub } = params;
  const orderId = String(order._id);
  const vendorId = String(sub.vendorId);

  await claimConsignment({
    orderId: order._id,
    subOrderId: sub._id,
    set: {
      "subOrders.$[so].status": ORDER_STATUS.CANCELLED,
      "subOrders.$[so].returnToSender": params.resolved,
    },
  });
  const status = await rollOrderStatus(order._id);

  const vendor = await Vendor.findById(sub.vendorId)
    .select("storeName")
    .lean<{ storeName?: string } | null>();
  const seller = vendor?.storeName || "A seller";

  // The goods are back on the shelf: unlike a parcel called off on the road,
  // this one is in the store's hands.
  const { restoreSubOrderInventory } = await import("@/lib/orders/order-inventory");
  await restoreSubOrderInventory({ orderId, vendorId }).catch((error: unknown) =>
    console.error("Failed to restock a parcel returned to sender:", error),
  );

  // A consignment already sitting in a payout must not be paid now.
  const { flagScheduledPayoutsForOrder } = await import("@/lib/finance/payout-requote");
  await flagScheduledPayoutsForOrder({
    orderId,
    vendorIds: [sub.vendorId],
    reason: `${seller}'s parcel came back undelivered and was cancelled.`,
  }).catch((error: unknown) =>
    console.error("Failed to flag payouts for a parcel returned to sender:", error),
  );

  if (status.to === ORDER_STATUS.CANCELLED && status.from !== ORDER_STATUS.CANCELLED) {
    const { reverseCouponUsageForOrder } = await import("@/lib/catalog/coupons");
    await reverseCouponUsageForOrder(orderId).catch((error: unknown) =>
      console.error("Failed to reverse coupon usage for a returned order:", error),
    );
  }
  if (status.to !== status.from) {
    const { notifyOrderStatus } = await import("@/lib/notifications/notifications");
    await notifyOrderStatus({ orderId, status: status.to }).catch((error: unknown) =>
      console.error("Failed to notify about a returned order:", error),
    );
  }

  await auditOrderCancelled(params.auditContext, order, {
    from: ORDER_STATUS.SHIPPED,
    by: "admin",
    consignmentOf: seller,
    reason: `Returned to sender — ${params.reason}`,
  });
  if (status.to !== status.from) {
    await auditOrderStatus(params.auditContext, order, {
      from: status.from,
      to: status.to,
      reason: `${seller}'s parcel came back undelivered`,
    });
  }

  // What the shopper paid for this parcel goes back: on a cash-on-delivery
  // order sold with an advance, its slice of the advance; on a prepaid order,
  // its whole share — less the return shipping, where the order's terms or the
  // store's setting keep it. Reported, never thrown — the parcel is back either
  // way, and the admin is told what happened to the money.
  const withhold = await returnShippingKept(order, sub, params.keepReturnShipping);
  const kept = withhold > 0 ? withhold : undefined;
  const { refundOrderCancellation } = await import("@/lib/orders/preorder-cancel-refund");
  const refund = await refundOrderCancellation({
    orderId,
    cancelledSubOrderIds: [sub._id],
    reason:
      kept !== undefined
        ? `Parcel returned to sender — ${params.reason} (return shipping of ${kept.toFixed(2)} ${String(order.currency || "").toUpperCase()} kept)`
        : `Parcel returned to sender — ${params.reason}`,
    actor: params.actorLabel || params.actorUserId,
    createdBy: params.actorUserId,
    auditContext: params.auditContext,
    ...(kept !== undefined ? { withhold: kept } : {}),
  }).catch((error: unknown) => {
    console.error("Failed to refund a parcel returned to sender:", error);
    return { refunded: false, reason: "The refund could not be issued" };
  });
  if (kept !== undefined) {
    const recorded = await Order.updateOne(
      { _id: order._id },
      { $set: { "subOrders.$[so].returnToSender.kept": kept } },
      { arrayFilters: [{ "so._id": sub._id }] },
    ).catch((error: unknown) => {
      console.error("Failed to record the return shipping kept:", error);
      return null;
    });
    // Kept from a cash-on-delivery advance: that part leaves what is held for
    // the shopper and becomes the store's, against the label it paid for.
    if (recorded && isCodAdvanceOrder(order)) {
      const { postOrderPaidSafely } = await import("@/lib/finance/post-events");
      postOrderPaidSafely(order._id);
    }
  }

  return { orderStatus: status.to, ...(refund ? { refund } : {}), ...(kept !== undefined ? { kept } : {}) };
}

/**
 * Whether a returned parcel's refund may keep its return shipping, and whether
 * it does unless someone says otherwise.
 *
 * On a cash-on-delivery order sold with an advance, only when the terms the
 * shopper accepted at checkout say so (`codAdvance.refusalPolicy`): keeping
 * part of an advance the shopper was never told about is not the store's to
 * decide afterwards. On any other order staff choose, starting from the
 * store's "keep return shipping" setting.
 */
export function returnShippingPolicy(
  order: Pick<IOrder, "paymentMethod" | "codAdvance">,
  keepSetting: boolean,
): { mayKeep: boolean; keepByDefault: boolean } {
  if (isCodAdvanceOrder(order)) {
    // "deduct_delivery": the shopper agreed to it. "manual": the shopper was
    // told the store decides with them, so staff may — never by default.
    const policy = order.codAdvance?.refusalPolicy;
    return {
      mayKeep: policy === "deduct_delivery" || policy === "manual",
      keepByDefault: policy === "deduct_delivery",
    };
  }
  return { mayKeep: true, keepByDefault: keepSetting };
}

/** What the store paid the courier for this parcel, in the order's currency; 0 when unknown. */
function labelCostOf(
  booking: { rate?: { amount?: number; currency?: string } | null } | null | undefined,
  orderCurrency: string | undefined,
): number {
  const amount = Number(booking?.rate?.amount) || 0;
  const currency = String(booking?.rate?.currency || "").toUpperCase();
  if (!(amount > 0) || currency !== String(orderCurrency || "").toUpperCase()) return 0;
  return Math.round(amount * 100) / 100;
}

async function keepSetting(): Promise<boolean> {
  const { getSettings } = await import("@/models/settings.model");
  const { resolveAddressHoldSettings } = await import("@/lib/orders/address-hold-policy");
  return resolveAddressHoldSettings((await getSettings()).shipping?.addressHold).keepReturnShipping;
}

/** The return shipping kept from a returned parcel's refund. */
async function returnShippingKept(
  order: IOrder,
  sub: SubOrder,
  requested: boolean | undefined,
): Promise<number> {
  const policy = returnShippingPolicy(order, await keepSetting());
  const keep = policy.mayKeep && (requested ?? policy.keepByDefault);
  if (!keep) return 0;
  const booking = await Shipment.findOne({
    orderId: order._id,
    subOrderId: sub._id,
    "purchase.state": "purchased",
  })
    .select("rate")
    .lean<{ rate?: { amount?: number; currency?: string } | null } | null>();
  const cost = labelCostOf(booking, order.currency);
  // Kept from the advance alone: the parcel's other money — its store credit —
  // goes back whole.
  return isCodAdvanceOrder(order) ? Math.min(cost, codAdvanceShareOf(order, sub)) : cost;
}

export interface ReturnToSenderOption {
  /** Out for delivery and not dealt with yet: staff can close it now. */
  resolvable: boolean;
  /** When tracking or staff said it is coming back, and the courier's words. */
  reportedAt?: Date;
  carrierStatus?: string;
  /** What the customer paid for this parcel — what calling it off refunds. */
  refundable: number;
  /** What the courier was paid for it, in the order's currency; 0 when unknown. */
  returnShipping: number;
  mayKeep: boolean;
  keepByDefault: boolean;
  /** What its courier was to collect at the door; 0 when nothing (a prepaid parcel cannot be partly delivered). */
  doorDue: number;
}

/**
 * For the order screen: every consignment out for delivery, what bringing it
 * back would refund, and whether its return shipping may be kept.
 */
export async function returnToSenderOptions(
  order: IOrder,
  bookings: Array<{ subOrderId?: unknown; purchase?: { state?: string } | null; rate?: { amount?: number; currency?: string } | null }>,
): Promise<Record<string, ReturnToSenderOption>> {
  const shipped = (order.subOrders || []).filter((sub) => canResolveReturnToSender(sub));
  if (shipped.length === 0) return {};
  const policy = returnShippingPolicy(order, await keepSetting());
  const { getSubOrderPreorderCollectedAmount } = await import("@/lib/orders/preorder-cancel-refund");
  const options: Record<string, ReturnToSenderOption> = {};
  for (const sub of shipped) {
    const booking = bookings.find(
      (row) => String(row.subOrderId) === String(sub._id) && row.purchase?.state === "purchased",
    );
    const report = isReturnToSenderOpen(sub) ? sub.returnToSender : undefined;
    options[String(sub._id)] = {
      resolvable: true,
      ...(report?.reportedAt ? { reportedAt: report.reportedAt } : {}),
      ...(report?.carrierStatus ? { carrierStatus: report.carrierStatus } : {}),
      refundable: getSubOrderPreorderCollectedAmount(
        order as Parameters<typeof getSubOrderPreorderCollectedAmount>[0],
        sub,
      ),
      // What keeping it would keep: from an advance, never more than the
      // parcel's own share of it (`returnShippingKept`).
      returnShipping: isCodAdvanceOrder(order)
        ? Math.min(labelCostOf(booking, order.currency), codAdvanceShareOf(order, sub))
        : labelCostOf(booking, order.currency),
      ...policy,
      doorDue: await doorDueOf(order, sub),
    };
  }
  return options;
}
