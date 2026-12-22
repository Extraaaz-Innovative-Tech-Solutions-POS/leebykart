import { connectDB } from "@/lib/db";
import { requireApprovedAffiliate } from "@/lib/affiliate/codes";
import { getStorefrontProducts } from "@/lib/products/storefront-products";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { effectiveVendorAffiliateRate } from "@/lib/affiliate/vendor-extra";
import { Vendor } from "@/models";
import { successResponse } from "@/lib/api/response";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import { withApi } from "@/lib/api/handler";

/**
 * GET /api/affiliate/products?search=
 * The link generator's product picker. Same search as the storefront's own
 * `/api/products`, plus each product's current vendor-funded extra rate
 * (P3-1) so the picker can show a "+N%" badge — the one thing a shopper-
 * facing product search has no reason to compute for everyone else.
 */
export const GET = withApi(
  { auth: "user" },
  async ({ request, session }) => {
    await requireApprovedAffiliate(session.user.id);
    await rateLimitByUser(
      request,
      session.user.id,
      "affiliate:products:search",
      "lenient",
      session.user.role,
    );

    await connectDB();
    const search = request.nextUrl.searchParams.get("search") || undefined;
    const [result, affiliateSettings] = await Promise.all([
      getStorefrontProducts({ search, limit: "10" }),
      getAffiliateSettings(),
    ]);
    // The admin's kill switch, not just a vendor's own opt-in: a vendor's
    // `affiliate.enabled` on its own document is never cleared when the
    // admin turns `vendorExtra` off (nothing writes to vendor docs when the
    // admin saves this settings tab), so without this check a badge granted
    // while the feature was on would keep showing forever after the admin
    // switched it off — `effectiveVendorAffiliateRate` itself intentionally
    // does not take the admin settings as an input (see its own doc comment
    // and the P3-2 contract notes), so every caller must gate on this flag
    // itself, same as `/api/vendor/affiliates` already does for the edit side.
    const vendorExtraEnabled = affiliateSettings.vendorExtra.enabled;

    // `getStorefrontProducts` populates `vendorId` into the full vendor doc
    // (storefront cards show the seller's name/logo) — never a bare id, so
    // `String(product.vendorId)` would stringify the whole object instead.
    const resolveVendorId = (value: unknown): string | null => {
      if (!value) return null;
      if (typeof value === "object" && "_id" in (value as Record<string, unknown>)) {
        return String((value as { _id: unknown })._id);
      }
      return String(value);
    };

    const vendorIds = vendorExtraEnabled
      ? [
          ...new Set(
            result.data
              .map((product) => resolveVendorId((product as { vendorId?: unknown }).vendorId))
              .filter((id): id is string => Boolean(id)),
          ),
        ]
      : [];
    const vendors = vendorIds.length
      ? await Vendor.find({ _id: { $in: vendorIds } })
          .select("affiliate")
          .lean()
      : [];
    const vendorsById = new Map(vendors.map((v) => [String(v._id), v]));

    return successResponse(
      result.data
        .filter((product) => (product as { slug?: string }).slug)
        .map((product) => {
          const typed = product as {
            _id: unknown;
            slug: string;
            name?: string;
            title?: string;
            vendorId?: unknown;
            collectionIds?: unknown[];
          };
          const vendorId = resolveVendorId(typed.vendorId);
          const vendor = vendorId ? vendorsById.get(vendorId) : null;
          const extraRate = vendor
            ? effectiveVendorAffiliateRate(
                vendor,
                String(typed._id),
                (typed.collectionIds || []).map(String),
              )
            : 0;
          return {
            value: `/products/${typed.slug}`,
            label: typed.name || typed.title || typed.slug,
            extraRatePercent: extraRate > 0 ? extraRate : undefined,
          };
        }),
    );
  },
);
