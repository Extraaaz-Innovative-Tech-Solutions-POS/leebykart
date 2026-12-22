import { VendorSubscription } from "@/models";
import { findLatestVendorApplication } from "@/lib/vendors/vendor-application";
import { VENDOR_APPLICATION_STATUS, VENDOR_SUBSCRIPTION_STATUS } from "@/config/app.config";

/** The same application-bound initial assignment the checkout route accepts. */
export async function findVendorPendingPayment(vendorId: string, userId: string) {
  const application = await findLatestVendorApplication({ vendorId, userId });
  if (
    application?.status !== VENDOR_APPLICATION_STATUS.APPROVED ||
    !["pending", "expired"].includes(String(application.paymentStatus))
  ) return null;

  const subscription = await VendorSubscription.findOne({
    vendorId,
    applicationId: application._id,
    status: VENDOR_SUBSCRIPTION_STATUS.INCOMPLETE,
    provider: "stripe",
  }).sort({ createdAt: -1, _id: -1 }).lean();
  if (!subscription || Number(subscription.planSnapshot?.price ?? 0) <= 0) return null;
  return { subscription, paymentDueAt: application.paymentDueAt ?? null };
}
