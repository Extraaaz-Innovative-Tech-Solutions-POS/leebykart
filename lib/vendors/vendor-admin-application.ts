import { VendorApplication } from "@/models";
import type { IVendor } from "@/types";
import { VENDOR_STATUS, VENDOR_APPLICATION_STATUS, VENDOR_APPLICATION_PAYMENT_STATUS } from "@/config/app.config";
/** Lazy, idempotent backfill for stores created outside the application wizard.
 * No payment, consent or subscription is invented. The assignment supplies its
 * own terms and still requires the vendor to pay through the normal rail.
 */
export async function ensureAdminVendorApplication(vendor: IVendor) {
    if (!vendor.userId)
        throw new Error("Vendor owner is missing");
    return VendorApplication.findOneAndUpdate({ userId: vendor.userId }, { $setOnInsert: {
            vendorId: vendor._id,
            status: vendor.status === VENDOR_STATUS.APPROVED
                ? VENDOR_APPLICATION_STATUS.APPROVED : VENDOR_APPLICATION_STATUS.SUBMITTED,
            paymentStatus: VENDOR_APPLICATION_PAYMENT_STATUS.NOT_REQUIRED,
            applicationData: {
                storeName: vendor.storeName,
                description: vendor.description || vendor.storeName,
                logo: vendor.logo, banner: vendor.banner, address: vendor.address,
                bankDetails: vendor.bankDetails, documents: vendor.documents,
            },
            submittedAt: new Date(),
        } }, { upsert: true, returnDocument: "after", runValidators: true });
}
