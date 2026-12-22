import "server-only";

import { ORDER_STATUS } from "@/config/app.config";
import { quantizeToCurrency } from "@/lib/intl/money";
import type { IOrder } from "@/types";
import { codAdvancePaid, codBalanceOf, isCodAdvanceOrder } from "@/lib/payments/cod-advance";
import { cashOnDeliveryDue } from "@/lib/shipping/carriers/build-request";

/**
 * A cash-on-delivery order sold with an advance, as every screen that shows
 * it says it (lib/payments/cod-advance.ts): what was paid online and through
 * what, what the doors still collect, and what happens to the advance if the
 * parcel is refused. The order total stays the whole order; these figures
 * split it, never add to it.
 */
export interface CodAdvanceView {
  /** Paid online at checkout. */
  paidOnline: number;
  /** The gateway it was paid through: `bkash`, `sslcommerz`, `card`. */
  gateway: string;
  /** What the doors still collect, across every parcel not yet handed over. */
  dueOnDelivery: number;
  /** What the order's whole cash-on-delivery balance was at checkout. */
  balanceAtCheckout: number;
  refusalPolicy: string;
  policyText?: string;
}

/**
 * The view, or null for any other order and for an advance not yet paid.
 *
 * What is due comes from the same per-parcel figure the courier is asked to
 * collect (`cashOnDeliveryDue`), so the screen and the courier agree: nothing
 * for a parcel already collected or called off, and nothing once the order
 * itself is cancelled.
 */
export function codAdvanceView(
  order: Pick<IOrder, "paymentMethod" | "paymentStatus" | "status" | "codAdvance" | "codBalanceAmount"> &
    Partial<IOrder>,
  fallbackCurrency = "USD",
): CodAdvanceView | null {
  if (!isCodAdvanceOrder(order) || !codAdvancePaid(order)) return null;
  const advance = order.codAdvance!;
  const live = (order.subOrders || []).filter(
    (sub) => sub && sub.status !== ORDER_STATUS.CANCELLED,
  );
  const currency = String(order.currency || fallbackCurrency).toUpperCase();
  const dueOnDelivery =
    order.status === ORDER_STATUS.CANCELLED
      ? 0
      : live.length > 0
        ? live.reduce(
            (sum, sub) =>
              sum +
              (cashOnDeliveryDue(
                order as Parameters<typeof cashOnDeliveryDue>[0],
                sub,
                fallbackCurrency,
              )?.amount ?? 0),
            0,
          )
        : order.paymentStatus === "paid"
          ? 0
          : codBalanceOf(order);
  // The rest paid online before it shipped is online money too.
  const balanceOnline = order.codBalancePayment?.paidAt
    ? Math.max(0, Number(order.codBalancePayment.amount) || 0)
    : 0;
  return {
    paidOnline: quantizeToCurrency((Number(advance.amount) || 0) + balanceOnline, currency),
    gateway: String(advance.gateway || ""),
    dueOnDelivery: quantizeToCurrency(dueOnDelivery, currency),
    balanceAtCheckout: codBalanceOf(order),
    refusalPolicy: String(advance.refusalPolicy || "refund_full"),
    ...(advance.policyText ? { policyText: advance.policyText } : {}),
  };
}

/** Refund providers that mean the money went back by hand — the door's cash. */
const BY_HAND = ["cod", "cash_on_delivery", "manual"];

/**
 * What of a cash-on-delivery advance order's door cash can still be paid back
 * by hand: what the doors that collected handed over, less what refunds by
 * hand already gave back (the part of a parcel a courier did not collect
 * among them). Zero before any door collected — then only the advance, on
 * its gateway, was ever paid.
 */
export async function codDoorCashRefundable(
  order: Pick<IOrder, "_id" | "paymentMethod" | "paymentStatus" | "codAdvance"> & Partial<IOrder>,
): Promise<number> {
  if (!isCodAdvanceOrder(order)) return 0;
  const doorCash = (order.subOrders || []).reduce((sum, sub) => {
    if (!sub || sub.status === ORDER_STATUS.CANCELLED) return sum;
    const settled = ["paid", "partially_refunded", "refunded"].includes(String(sub.paymentStatus || ""));
    return settled ? sum + Math.max(0, Number(sub.codCollectedAmount) || 0) : sum;
  }, 0);
  if (!(doorCash > 0)) return 0;
  const { PaymentTransaction } = await import("@/models/payment-transaction.model");
  const [byHand] = await PaymentTransaction.aggregate<{ total: number }>([
    {
      $match: {
        orderId: order._id,
        type: "refund",
        status: "succeeded",
        provider: { $in: BY_HAND },
      },
    },
    { $group: { _id: null, total: { $sum: "$grossAmount" } } },
  ]);
  const currency = String(order.currency || "USD").toUpperCase();
  return quantizeToCurrency(Math.max(0, doorCash - Number(byHand?.total || 0)), currency);
}

/**
 * What of a cash-on-delivery order's advance its gateway can still give back:
 * the advance, less the refunds that went back through that gateway.
 */
export async function codAdvanceRefundableOnline(
  order: Pick<IOrder, "_id" | "paymentMethod" | "paymentStatus" | "codAdvance"> & Partial<IOrder>,
): Promise<number> {
  if (!isCodAdvanceOrder(order) || !codAdvancePaid(order)) return 0;
  const providerOf = (gateway: string) => (gateway === "card" ? "stripe" : gateway);
  const advanceGateway = String(order.codAdvance?.gateway || "").toLowerCase();
  // A recorded advance was paid outside any gateway; the rest paid online is
  // its own gateway's to give back.
  const advanceOnline = advanceGateway === "manual" ? 0 : Number(order.codAdvance?.amount) || 0;
  const balanceGateway = order.codBalancePayment?.paidAt
    ? String(order.codBalancePayment.gateway || "").toLowerCase()
    : "";
  const balanceOnline = balanceGateway ? Number(order.codBalancePayment?.amount) || 0 : 0;
  const providers = [
    ...(advanceOnline > 0 ? [providerOf(advanceGateway)] : []),
    ...(balanceGateway ? [providerOf(balanceGateway)] : []),
  ];
  if (providers.length === 0) return 0;
  const { PaymentTransaction } = await import("@/models/payment-transaction.model");
  const [online] = await PaymentTransaction.aggregate<{ total: number }>([
    { $match: { orderId: order._id, type: "refund", status: "succeeded", provider: { $in: providers } } },
    { $group: { _id: null, total: { $sum: "$grossAmount" } } },
  ]);
  const currency = String(order.currency || "USD").toUpperCase();
  return quantizeToCurrency(
    Math.max(0, advanceOnline + balanceOnline - Number(online?.total || 0)),
    currency,
  );
}
