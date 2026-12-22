import * as z from "zod";
import { connectDB } from "@/lib/db";
import { Vendor } from "@/models";
import { getSettings } from "@/models/settings.model";
import { NotFoundError, ValidationError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import { requireApprovedVendorByUserId } from "@/lib/access/vendor-guard";
import { assertVendorPermission } from "@/lib/access/rbac";
import { VENDOR_PERMISSIONS } from "@/config/permissions.config";
import { withApi } from "@/lib/api/handler";
import { audit, createAuditContext } from "@/lib/audit";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { loyaltyVendorFundingRule } from "@/lib/loyalty/vendor-funding";

/**
 * Whether this seller pays for the loyalty points shoppers spend on their goods
 * (lib/loyalty/vendor-funding.ts). A seller can only switch it on while the
 * store runs loyalty and allows it (Settings → Loyalty), and can switch it off
 * at any time. What a consignment bears is frozen when it is ordered, so
 * changing it moves no order already placed.
 */

const BodySchema = z.object({ enabled: z.boolean() });

async function status(vendor: { loyaltyFunding?: { enabled?: boolean | null } | null }) {
  const settings = await getSettings();
  const rule = loyaltyVendorFundingRule(settings.orders);
  return {
    // Whether the store lets sellers fund points right now.
    available: isLoyaltyOn(settings.orders) && rule.enabled,
    percent: rule.percent,
    enabled: vendor.loyaltyFunding?.enabled === true,
    currency: String(settings.general?.defaultCurrency || "USD").toUpperCase(),
  };
}

export const GET = withApi({ auth: "user" }, async ({ request, session }) => {
  await assertVendorPermission(
    session.user,
    VENDOR_PERMISSIONS.VIEW_STORE_SETTINGS,
    "You do not have permission to view store settings",
  );
  await rateLimitByUser(request, session.user.id, "vendor:loyalty-funding:read", "lenient", session.user.role);

  await connectDB();
  const settings = await getSettings();
  if (!settings.multiVendorMode?.enabled) throw new NotFoundError("Vendor");
  const vendor = await requireApprovedVendorByUserId(session.user.id, { allowPaymentRequiredSetup: true });
  return successResponse(await status(vendor));
});

export const PUT = withApi({ auth: "user", demo: "block-mutations" }, async ({ request, session }) => {
  const body = await validateBody(request, BodySchema);
  await assertVendorPermission(
    session.user,
    VENDOR_PERMISSIONS.EDIT_STORE_SETTINGS,
    "You do not have permission to update store settings",
  );
  await rateLimitByUser(request, session.user.id, "vendor:loyalty-funding:update", "moderate", session.user.role);

  await connectDB();
  const settings = await getSettings();
  if (!settings.multiVendorMode?.enabled) throw new NotFoundError("Vendor");
  const vendor = await requireApprovedVendorByUserId(session.user.id, { allowPaymentRequiredSetup: true });

  const before = await status(vendor);
  // Switching it off is always allowed; switching it on needs the store's yes.
  if (body.enabled && !before.available) {
    throw new ValidationError("Your store is not letting sellers fund loyalty points right now");
  }
  if (before.enabled === body.enabled) return successResponse(before);

  await Vendor.findByIdAndUpdate(vendor._id, {
    $set: { loyaltyFunding: { enabled: body.enabled, updatedAt: new Date() } },
  });

  await audit(createAuditContext(request, session, { vendorId: vendor._id }), {
    action: "SETTINGS_CHANGE",
    resource: "vendor",
    resourceId: String(vendor._id),
    resourceName: vendor.storeName,
    changes: {
      before: { loyaltyFunding: before.enabled },
      after: { loyaltyFunding: body.enabled },
      fields: ["loyaltyFunding"],
      summary: body.enabled
        ? `Started funding loyalty points (${before.percent}% of what shoppers spend on their goods)`
        : "Stopped funding loyalty points",
    },
  });

  return successResponse({ ...before, enabled: body.enabled });
});
