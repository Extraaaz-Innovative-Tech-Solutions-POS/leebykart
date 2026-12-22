import { VENDOR_PERMISSIONS } from "@/config/permissions.config";
import { connectDB } from "@/lib/db";
import { assertVendorPermission } from "@/lib/access/rbac";
import { requireApprovedVendorByUserId } from "@/lib/access/vendor-guard";
import { Collection, Product } from "@/models";
import { getSettings } from "@/models/settings.model";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { NotFoundError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import { sanitizeSearchString } from "@/lib/api/validate";
import { withApi } from "@/lib/api/handler";

/**
 * GET /api/vendor/affiliates/collections?search=
 * Collections that hold at least one of this vendor's OWN products — "the
 * vendor's own catalogue" extends to collections the same way it does to
 * products: a collection a vendor has nothing in is not theirs to override.
 */
export const GET = withApi(
  { auth: "user" },
  async ({ request, session }) => {
    await assertVendorPermission(
      session.user,
      VENDOR_PERMISSIONS.VIEW_DISCOUNTS,
      "You do not have permission to view this",
    );
    await rateLimitByUser(
      request,
      session.user.id,
      "vendor:affiliates:collections:search",
      "lenient",
      session.user.role,
    );

    await connectDB();
    const settings = await getSettings();
    const affiliate = await getAffiliateSettings();
    if (!settings.multiVendorMode?.enabled || !affiliate.vendorExtra.enabled) {
      throw new NotFoundError("Vendor affiliate extra");
    }

    const vendor = await requireApprovedVendorByUserId(session.user.id);
    const search = sanitizeSearchString(
      request.nextUrl.searchParams.get("search") || "",
    );

    const ownedCollectionIds = await Product.distinct("collectionIds", {
      vendorId: vendor._id,
    });
    if (!ownedCollectionIds.length) {
      return successResponse([]);
    }

    const query: Record<string, unknown> = { _id: { $in: ownedCollectionIds } };
    if (search) {
      query.title = { $regex: search, $options: "i" };
    }

    const collections = await Collection.find(query)
      .select("title")
      .sort({ title: 1 })
      .limit(20)
      .lean();

    return successResponse(
      collections.map((c) => ({ value: String(c._id), label: c.title as string })),
    );
  },
);
