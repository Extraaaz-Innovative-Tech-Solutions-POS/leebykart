import * as z from "zod";
import { Affiliate, AFFILIATE_GROUP } from "@/models";
import { connectDB } from "@/lib/db";
import { withApi } from "@/lib/api/handler";
import { validateBody, isValidObjectId } from "@/lib/api/validate";
import { notFoundResponse, successResponse } from "@/lib/api/response";
import { auditUpdate, createAuditContext } from "@/lib/audit";

type RouteParams = { id: string };

const GroupSchema = z.object({
  group: z.enum([AFFILIATE_GROUP.STANDARD, AFFILIATE_GROUP.COUPON_SITE]),
});

/**
 * PATCH /api/admin/affiliates/[id]/group
 *
 * Separate from `decide` and `rate`: this only ever changes `group`, which
 * P1-2's rate resolution reads to scale a `coupon_site` affiliate's rate by
 * `couponSiteRateFactor` (D2) — a deal-aggregator site that republishes
 * codes rather than referring its own audience, priced lower accordingly.
 */
export const PATCH = withApi<RouteParams>(
  { auth: "admin", rateLimit: { action: "admin:affiliates:group", preset: "moderate" } },
  async ({ request, params, session }) => {
    const { id } = params;
    if (!isValidObjectId(id)) return notFoundResponse("Affiliate");
    const { group } = await validateBody(request, GroupSchema);

    await connectDB();
    const before = await Affiliate.findById(id).lean();
    if (!before) return notFoundResponse("Affiliate");

    const affiliate = await Affiliate.findByIdAndUpdate(id, { group }, { new: true }).lean();
    if (!affiliate) return notFoundResponse("Affiliate");

    const audit = createAuditContext(request, session);
    await auditUpdate(
      audit,
      "affiliate",
      id,
      before as unknown as Record<string, unknown>,
      affiliate as unknown as Record<string, unknown>,
    );

    return successResponse({ _id: String(affiliate._id), group: affiliate.group });
  },
);
