import { VendorSubscription } from "@/models";
import type { Types } from "mongoose";
import { VENDOR_SUBSCRIPTION_STATUS } from "@/config/app.config";

/**
 * Keep the most recent lapsed period payable after expiry frees its slot.
 * Looking at the latest row also prevents an old expired plan resurfacing
 * after an admin has cancelled or replaced it with a new assignment.
 */
export async function findVendorRenewalSubscription(vendorId: Types.ObjectId | string) {
  const subscription = await VendorSubscription.findOne({ vendorId })
    .sort({ occupiesActiveSlot: -1, createdAt: -1, _id: -1 })
    .lean();
  if (
    subscription?.occupiesActiveSlot ||
    (subscription?.status === VENDOR_SUBSCRIPTION_STATUS.EXPIRED &&
      subscription.provider !== "stripe")
  ) {
    return subscription;
  }
  return null;
}
