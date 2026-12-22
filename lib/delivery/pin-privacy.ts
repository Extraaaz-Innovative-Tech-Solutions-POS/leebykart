import { connectDB } from "@/lib/db";
import { DeliveryJob, DESTINATION_SOURCE } from "@/models/delivery-job.model";
import { Order } from "@/models/order.model";

/**
 * A deleted account's delivery pins go with it (module spec §20: a pin "is
 * included when a customer's data is exported or deleted"). The saved
 * addresses are the account's and are deleted with it; the orders the account
 * placed are business records the store keeps (lib/customers/user-cleanup.ts),
 * so what is removed from them is only the pin — the precise point the
 * shopper dropped, beyond the address the order was sent to — and the same
 * point copied onto the delivery job. Never blocks the deletion.
 */
export async function scrubDeliveryPins(userId: string): Promise<{ orders: number; jobs: number }> {
  try {
    await connectDB();
    const orders = await Order.find({ customerId: userId, "shippingAddress.pin": { $exists: true } })
      .select("_id")
      .lean<Array<{ _id: unknown }>>();
    if (!orders.length) return { orders: 0, jobs: 0 };
    const ids = orders.map((order) => order._id);
    await Order.updateMany({ _id: { $in: ids } }, { $unset: { "shippingAddress.pin": 1 } });
    const jobs = await DeliveryJob.updateMany(
      { orderId: { $in: ids }, "destination.source": DESTINATION_SOURCE.PIN },
      {
        $set: { "destination.source": DESTINATION_SOURCE.UNRESOLVED },
        $unset: { "destination.lat": 1, "destination.lng": 1 },
      },
    );
    return { orders: ids.length, jobs: jobs.modifiedCount ?? 0 };
  } catch (error) {
    console.error("Could not remove the delivery pins of a deleted account", userId, error);
    return { orders: 0, jobs: 0 };
  }
}
