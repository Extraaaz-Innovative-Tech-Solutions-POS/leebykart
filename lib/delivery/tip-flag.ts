import { Order } from "@/models/order.model";

/**
 * The held tip is settled, one way or the other: an order marked `tipHeld`
 * (module spec §10) no longer waits on one once every tip is paid to its rider
 * or given back to the customer, and the sweep stops reading it.
 */
export async function clearTipHeldFlag(orderId: unknown): Promise<void> {
  await Order.updateOne(
    {
      _id: orderId,
      tipHeld: true,
      subOrders: {
        $not: {
          $elemMatch: {
            tip: { $gt: 0 },
            tipPaidAt: { $exists: false },
            tipRefundedAt: { $exists: false },
          },
        },
      },
    },
    { $unset: { tipHeld: "" } },
  ).catch((error) => console.error("Failed to settle an order's held tip flag:", error));
}
