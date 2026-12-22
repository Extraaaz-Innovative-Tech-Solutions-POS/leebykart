/**
 * POST /api/affiliate/tax — an affiliate's own tax/KYC submission (P4-2).
 * Only meaningful while `settings.affiliate.requireTaxInfo` is on, but not
 * refused when it is off: a store that turns the gate on later should not
 * lose whatever an affiliate already sent in.
 */

import "server-only";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { Affiliate } from "@/models";
import { AffiliateTaxInfoSchema, submitAffiliateTaxInfo } from "@/lib/affiliate/tax";

export const POST = withApi(
  { auth: "user", rateLimit: { action: "affiliate:tax:submit", preset: "moderate" } },
  async ({ request, session }) => {
    const input = await validateBody(request, AffiliateTaxInfoSchema);
    const affiliate = await Affiliate.findOne({ userId: session.user.id }).select("_id").lean();
    if (!affiliate) throw new NotFoundError("Affiliate");

    await submitAffiliateTaxInfo({ affiliateId: String(affiliate._id), input });
    return successResponse({ status: "submitted" });
  },
);
