import * as z from "zod";
import { VENDOR_PERMISSIONS } from "@/config/permissions.config";
import { connectDB } from "@/lib/db";
import { assertVendorPermission } from "@/lib/access/rbac";
import { requireApprovedVendorByUserId } from "@/lib/access/vendor-guard";
import { Collection, Product, Vendor } from "@/models";
import { getSettings } from "@/models/settings.model";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import {
  MAX_VENDOR_AFFILIATE_COLLECTION_OVERRIDES,
  MAX_VENDOR_AFFILIATE_PRODUCT_OVERRIDES,
  normalizeVendorAffiliateSettings,
  planVendorAffiliateBaseChange,
  resolveVendorAffiliateDisplay,
  validateVendorAffiliateInput,
} from "@/lib/affiliate/vendor-extra";
import { NotFoundError, ValidationError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import { validateBody } from "@/lib/api/validate";
import { withApi } from "@/lib/api/handler";

const VendorAffiliateUpdateSchema = z.object({
  enabled: z.boolean(),
  extraRate: z.number().min(0).max(100),
  productOverrides: z
    .array(
      z.object({
        productId: z.string().min(1),
        rate: z.number().min(0).max(100),
      }),
    )
    .max(MAX_VENDOR_AFFILIATE_PRODUCT_OVERRIDES),
  collectionOverrides: z
    .array(
      z.object({
        collectionId: z.string().min(1),
        rate: z.number().min(0).max(100),
      }),
    )
    .max(MAX_VENDOR_AFFILIATE_COLLECTION_OVERRIDES),
});

/** The names behind stored override ids, for the settings card to render. */
async function withOverrideLabels(
  vendorId: unknown,
  display: ReturnType<typeof resolveVendorAffiliateDisplay>,
) {
  const [products, collections] = await Promise.all([
    display.productOverrides.length
      ? Product.find({
          _id: { $in: display.productOverrides.map((o) => o.productId) },
          vendorId,
        })
          .select("title")
          .lean()
      : [],
    display.collectionOverrides.length
      ? Collection.find({
          _id: { $in: display.collectionOverrides.map((o) => o.collectionId) },
        })
          .select("title")
          .lean()
      : [],
  ]);
  const productTitles = new Map(products.map((p) => [String(p._id), p.title as string]));
  const collectionTitles = new Map(
    collections.map((c) => [String(c._id), c.title as string]),
  );
  return {
    ...display,
    productOverrides: display.productOverrides.map((o) => ({
      ...o,
      title: productTitles.get(o.productId) ?? null,
    })),
    collectionOverrides: display.collectionOverrides.map((o) => ({
      ...o,
      title: collectionTitles.get(o.collectionId) ?? null,
    })),
  };
}

/**
 * GET /api/vendor/affiliates
 * The current vendor's own Vendor.affiliate, resolved for "now" (any pending
 * decrease still shown as pending), plus the admin's vendorExtra rule the
 * card needs to render its controls (min/max rate, the notice period).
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
      "vendor:affiliates:read",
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
    const display = resolveVendorAffiliateDisplay(
      normalizeVendorAffiliateSettings(vendor.affiliate),
    );
    const withLabels = await withOverrideLabels(vendor._id, display);

    return successResponse({
      affiliate: withLabels,
      vendorExtra: {
        minRate: affiliate.vendorExtra.minRate,
        maxRate: affiliate.vendorExtra.maxRate,
        decreaseNoticeDays: affiliate.vendorExtra.decreaseNoticeDays,
      },
    });
  },
);

/**
 * PATCH /api/vendor/affiliates
 * Save the vendor's opt-in, extra rate and overrides. Validated against the
 * admin's vendorExtra rule and against this vendor's own catalogue — an
 * override on a product or collection with no stock here is refused outright
 * rather than silently dropped, so a vendor is never left wondering why a
 * save "did nothing".
 */
export const PATCH = withApi(
  { auth: "user" },
  async ({ request, session }) => {
    await assertVendorPermission(
      session.user,
      VENDOR_PERMISSIONS.EDIT_DISCOUNTS,
      "You do not have permission to edit this",
    );
    await rateLimitByUser(
      request,
      session.user.id,
      "vendor:affiliates:update",
      "moderate",
      session.user.role,
    );

    await connectDB();
    const settings = await getSettings();
    const affiliateSettings = await getAffiliateSettings();
    if (!settings.multiVendorMode?.enabled || !affiliateSettings.vendorExtra.enabled) {
      throw new NotFoundError("Vendor affiliate extra");
    }

    const vendor = await requireApprovedVendorByUserId(session.user.id);
    const body = await validateBody(request, VendorAffiliateUpdateSchema);

    const productIds = [...new Set(body.productOverrides.map((o) => o.productId))];
    if (productIds.length !== body.productOverrides.length) {
      throw new ValidationError({ productOverrides: ["Duplicate product"] });
    }
    const collectionIds = [...new Set(body.collectionOverrides.map((o) => o.collectionId))];
    if (collectionIds.length !== body.collectionOverrides.length) {
      throw new ValidationError({ collectionOverrides: ["Duplicate collection"] });
    }

    // Ownership: a vendor may only set an override on its own catalogue — a
    // product id belonging to another vendor, or a collection this vendor has
    // no product in, is refused rather than quietly ignored.
    if (productIds.length) {
      const owned = await Product.countDocuments({
        _id: { $in: productIds },
        vendorId: vendor._id,
      });
      if (owned !== productIds.length) {
        throw new ValidationError({
          productOverrides: ["One or more products are not in your catalogue"],
        });
      }
    }
    if (collectionIds.length) {
      const ownedCollectionIds = await Product.distinct("collectionIds", {
        vendorId: vendor._id,
        collectionIds: { $in: collectionIds },
      });
      const ownedSet = new Set(ownedCollectionIds.map(String));
      if (!collectionIds.every((id) => ownedSet.has(id))) {
        throw new ValidationError({
          collectionOverrides: ["One or more collections have none of your products"],
        });
      }
    }

    const errors = validateVendorAffiliateInput(body, affiliateSettings.vendorExtra);
    if (errors.length) {
      throw new ValidationError({ affiliate: errors });
    }

    const current = normalizeVendorAffiliateSettings(vendor.affiliate);
    const base = planVendorAffiliateBaseChange(
      current,
      { enabled: body.enabled, extraRate: body.extraRate },
      affiliateSettings.vendorExtra.decreaseNoticeDays,
    );

    const updated = await Vendor.findByIdAndUpdate(
      vendor._id,
      {
        $set: {
          affiliate: {
            ...base,
            productOverrides: body.productOverrides,
            collectionOverrides: body.collectionOverrides,
          },
        },
      },
      { new: true, runValidators: true },
    ).lean();

    const display = resolveVendorAffiliateDisplay(
      normalizeVendorAffiliateSettings(updated?.affiliate),
    );
    const withLabels = await withOverrideLabels(vendor._id, display);
    return successResponse({ affiliate: withLabels });
  },
);
