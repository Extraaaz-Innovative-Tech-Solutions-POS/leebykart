import "server-only";

import { codAdvanceReceipt } from "@/lib/payments/cod-advance";

/**
 * The cash-on-delivery advance split for a success page that has just
 * confirmed an order: what was paid now and what the courier collects.
 * Undefined for any other order, so the response is unchanged for them.
 *
 * The order model is loaded when asked, and a failure to read it is no
 * receipt rather than an error: a verify answers whether or not this extra
 * line can be shown.
 */
export async function codAdvanceReceiptForOrder(
  orderId: unknown,
  /** When the verify knows the order only by its number. */
  orderNumber?: string | null,
): Promise<{ paidNow: number; dueOnDelivery: number } | undefined> {
  if (!orderId && !orderNumber) return undefined;
  try {
    const { Order } = await import("@/models/order.model");
    const order = await Order.findOne(orderId ? { _id: orderId } : { orderNumber })
      .select("paymentMethod paymentStatus codAdvance codBalanceAmount")
      .lean();
    return codAdvanceReceipt(order as Parameters<typeof codAdvanceReceipt>[0]) ?? undefined;
  } catch (error) {
    console.error("Failed to read the cash-on-delivery advance for a receipt:", error);
    return undefined;
  }
}
