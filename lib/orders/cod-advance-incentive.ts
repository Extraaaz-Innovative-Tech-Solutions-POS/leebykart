import { Order } from "@/models/order.model";
import { User } from "@/models";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";

/**
 * The store credit promised at checkout for paying a cash-on-delivery advance
 * online (`codAdvance.incentiveCredit`, from the store's settings then),
 * given once the order is delivered and paid. Once per order, claimed on the
 * order before anything is issued; never for a guest, who has no account to
 * hold credit, nor for an advance staff recorded by hand.
 */
export async function grantCodAdvanceIncentive(orderId: unknown): Promise<boolean> {
  try {
    const order = await Order.findOneAndUpdate(
      {
        _id: orderId,
        status: ORDER_STATUS.DELIVERED,
        paymentStatus: { $in: [PAYMENT_STATUS.PAID, PAYMENT_STATUS.PARTIALLY_REFUNDED] },
        "codAdvance.incentiveCredit": { $gt: 0 },
        "codAdvance.incentiveGrantedAt": { $exists: false },
        "codAdvance.gateway": { $ne: "manual" },
        guestEmail: { $in: [null, ""] },
      },
      { $set: { "codAdvance.incentiveGrantedAt": new Date() } },
      { returnDocument: "after" },
    )
      .select("orderNumber customerId currency codAdvance")
      .lean<{
        _id: unknown;
        orderNumber?: string;
        customerId?: unknown;
        currency?: string;
        codAdvance?: { incentiveCredit?: number };
      } | null>();
    if (!order) return false;
    const amount = Number(order.codAdvance?.incentiveCredit) || 0;
    if (!(amount > 0) || !order.customerId || !(await User.exists({ _id: order.customerId }))) {
      return false;
    }
    const { issueStoreCredit } = await import("@/lib/store-credit/store-credit");
    const lot = await issueStoreCredit({
      customerId: order.customerId as never,
      currency: String(order.currency || "USD"),
      amount,
      source: "goodwill",
      orderId: order._id as never,
      note: `For paying the advance of order ${order.orderNumber} online`,
      idempotencyKey: `cod-advance-incentive:${String(order._id)}`,
    }).catch(async (error: unknown) => {
      // Not given: the claim goes, so the next delivery settlement tries again.
      await Order.updateOne({ _id: order._id }, { $unset: { "codAdvance.incentiveGrantedAt": "" } }).catch(
        () => undefined,
      );
      throw error;
    });
    const { notifyStoreCreditIssued } = await import("@/lib/store-credit/store-credit-notify");
    await notifyStoreCreditIssued({
      customerId: String(order.customerId),
      lotId: (lot as { _id?: unknown })._id as never,
      amount,
      currency: String(order.currency || "USD"),
      reason: "goodwill",
    }).catch((error: unknown) => console.error("Failed to tell a shopper about their advance reward:", error));
    return true;
  } catch (error) {
    console.error(`Failed to give the advance reward on order ${String(orderId)}:`, error);
    return false;
  }
}
