import "server-only";

import { Order, Shipment } from "@/models";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { audit, type AuditContext } from "@/lib/audit";
import { quantizeToCurrency } from "@/lib/intl/money";
import { allocateOrderCodAdvance } from "@/lib/payments/cod-advance-allocation";
import { resolveCodAdvanceSettings } from "@/lib/payments/cod-advance-settings";
import { orderCreditApplied } from "@/lib/store-credit/order-credit";
import { getSettings } from "@/models/settings.model";
import type { IOrder } from "@/types";

/** How a recorded advance reached the store. */
export const RECORDED_ADVANCE_METHODS = ["bkash", "nagad", "rocket", "bank", "cash", "other"] as const;
export type RecordedAdvanceMethod = (typeof RECORDED_ADVANCE_METHODS)[number];

/**
 * Staff record an advance a shopper paid outside the store's checkout — sent
 * to a personal bKash, a bank transfer — on a cash-on-delivery order that has
 * not left yet. The order becomes what a checkout advance makes it
 * (lib/payments/cod-advance.ts): partly paid, each parcel carrying its share,
 * the courier asked only for the rest. The money is booked into the store's
 * own bank, never a gateway, and anything given back of it goes back by hand.
 *
 * Refused once a parcel has shipped or a label was bought: the courier was
 * already told the whole amount.
 */
export async function recordCodAdvance(params: {
  orderId: string;
  amount: number;
  method: RecordedAdvanceMethod;
  reference?: string;
  note?: string;
  actorLabel: string;
  auditContext: AuditContext;
  /** Limits which orders this actor may reach (scoped staff). */
  scopeFilter?: Record<string, unknown>;
}): Promise<{ amount: number; balance: number }> {
  const order = await Order.findOne({ ...(params.scopeFilter || {}), _id: params.orderId }).lean<IOrder | null>();
  if (!order) throw new NotFoundError("Order");

  if (String(order.paymentMethod || "").toLowerCase() !== "cod") {
    throw new ValidationError("Only a cash-on-delivery order can have an advance recorded.");
  }
  if (Number(order.codAdvance?.amount || 0) > 0) {
    throw new ConflictError("This order already has an advance.");
  }
  if (order.paymentStatus !== PAYMENT_STATUS.PENDING) {
    throw new ValidationError("Only an unpaid cash-on-delivery order can have an advance recorded.");
  }
  if (
    ![ORDER_STATUS.PENDING, ORDER_STATUS.PROCESSING].includes(order.status as never) ||
    (order.subOrders || []).some(
      (sub) => sub.status !== ORDER_STATUS.CANCELLED && ![ORDER_STATUS.PENDING, ORDER_STATUS.PROCESSING].includes(sub.status as never),
    )
  ) {
    throw new ValidationError("Record the advance before the order ships.");
  }
  if (await Shipment.exists({ orderId: order._id, "purchase.state": "purchased" })) {
    throw new ValidationError(
      "A courier label was already bought for the full amount. Void it, record the advance, then book again.",
    );
  }

  const settings = await getSettings();
  const currency = String(order.currency || settings.general?.defaultCurrency || "USD").toUpperCase();
  const amount = quantizeToCurrency(Number(params.amount), currency);
  const payable = quantizeToCurrency(Number(order.total || 0) - orderCreditApplied(order), currency);
  if (!(amount > 0)) throw new ValidationError({ amount: ["Enter the advance the shopper paid."] });
  if (!(amount < payable)) {
    throw new ValidationError({
      amount: [
        `Enter less than the ${payable.toFixed(2)} ${currency} still owed. For all of it, mark the order paid.`,
      ],
    });
  }

  const { shares, balance } = allocateOrderCodAdvance(
    { ...order, currency } as Parameters<typeof allocateOrderCodAdvance>[0],
    { online: amount, rule: "fixed" },
  );
  const now = new Date();
  const policy = resolveCodAdvanceSettings(settings.payment?.cod?.advance);
  const set: Record<string, unknown> = {
    codAdvance: {
      amount,
      currency,
      gateway: "manual",
      ruleAmount: amount,
      rule: { kind: "fixed", amount },
      refusalPolicy: policy.refusalPolicy,
      ...(policy.explanation ? { policyText: policy.explanation } : {}),
      paidAt: now,
      recorded: {
        method: params.method,
        ...(params.reference?.trim() ? { reference: params.reference.trim() } : {}),
        ...(params.note?.trim() ? { note: params.note.trim() } : {}),
        by: params.actorLabel,
      },
    },
    codBalanceAmount: balance,
    paymentStatus: PAYMENT_STATUS.PARTIALLY_PAID,
    paidAt: now,
  };
  (order.subOrders || []).forEach((sub, index) => {
    set[`subOrders.${index}.advanceShare`] = shares[index] ?? 0;
    if (sub.status !== ORDER_STATUS.CANCELLED) {
      set[`subOrders.${index}.paymentStatus`] = PAYMENT_STATUS.PARTIALLY_PAID;
    }
  });

  // Only over the order as it was read: unpaid, no advance, not yet out.
  const written = await Order.updateOne(
    {
      _id: order._id,
      paymentStatus: PAYMENT_STATUS.PENDING,
      "codAdvance.amount": { $not: { $gt: 0 } },
      status: order.status,
      "subOrders.0._id": order.subOrders?.[0]?._id,
    },
    { $set: set },
  );
  if (written.modifiedCount === 0) {
    throw new ConflictError("This order changed while you were looking at it. Refresh and try again.");
  }

  // The charge row is the advance's, and the ledger follows it: into the
  // store's bank, held for the shopper until the doors collect.
  const { ensureChargeTransaction } = await import("@/lib/payments/payment-transactions");
  await ensureChargeTransaction({
    _id: String(order._id),
    orderNumber: order.orderNumber,
    paymentMethod: order.paymentMethod,
    paymentStatus: PAYMENT_STATUS.PARTIALLY_PAID,
    subtotal: order.subtotal,
    shippingCost: order.shippingCost,
    tax: order.tax,
    discount: order.discount,
    total: order.total,
    currency,
    channel: order.channel || "online",
    createdAt: order.createdAt,
  }).catch((error: unknown) => console.error("Failed to record the advance's charge:", error));

  await audit(params.auditContext, {
    action: "UPDATE",
    resource: "order",
    resourceId: String(order._id),
    resourceName: order.orderNumber ? `Order #${order.orderNumber}` : undefined,
    changes: {
      before: { paymentStatus: PAYMENT_STATUS.PENDING },
      after: { paymentStatus: PAYMENT_STATUS.PARTIALLY_PAID },
      fields: ["paymentStatus", "codAdvance"],
      summary: `Advance of ${amount.toFixed(2)} ${currency} recorded (${params.method}${
        params.reference?.trim() ? ` ${params.reference.trim()}` : ""
      }); the courier collects ${balance.toFixed(2)} ${currency}`,
    },
  });

  return { amount, balance };
}
