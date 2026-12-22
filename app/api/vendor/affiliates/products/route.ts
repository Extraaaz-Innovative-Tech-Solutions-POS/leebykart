import { VENDOR_PERMISSIONS } from "@/config/permissions.config";
import { connectDB } from "@/lib/db";
import { assertVendorPermission } from "@/lib/access/rbac";
import { requireApprovedVendorByUserId } from "@/lib/access/vendor-guard";
import { Product } from "@/models";
import { getSettings } from "@/models/settings.model";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { NotFoundError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import { sanitizeSearchString } from "@/lib/api/validate";
import { withApi } from "@/lib/api/handler";

/**
 * GET /api/vendor/affiliates/products?search=
 * Products from this vendor's OWN catalogue only — the override picker's
 * search, scoped server-side rather than trusting the client to filter.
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
      "vendor:affiliates:products:search",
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

    const query: Record<string, unknown> = { vendorId: vendor._id };
    if (search) {
      query.title = { $regex: search, $options: "i" };
    }

    const products = await Product.find(query)
      .select("title")
      .sort({ title: 1 })
      .limit(20)
      .lean();

    return successResponse(
      products.map((p) => ({ value: String(p._id), label: p.title as string })),
    );
  },
);
