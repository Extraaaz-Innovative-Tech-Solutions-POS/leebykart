import "server-only";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { successResponse } from "@/lib/api/response";
import { requireApprovedAffiliate } from "@/lib/affiliate/codes";
import { createAffiliateCoupon } from "@/lib/affiliate/affiliate-coupons";

const CreateSchema = z.object({
  code: z.string().trim().min(3).max(20).optional(),
});

/**
 * POST /api/affiliate/coupon — the affiliate's own way to make their one
 * personal coupon code (the admin can also do this from the affiliate
 * detail page; see app/api/admin/affiliates/[id]/coupon). Disabling it is
 * the admin's action alone, so there is no DELETE here.
 */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "affiliate:coupon:create", preset: "moderate" } },
  async ({ request, session }) => {
    const affiliate = await requireApprovedAffiliate(session.user.id);
    const { code } = await validateBody(request, CreateSchema);

    const coupon = await createAffiliateCoupon({
      affiliateId: affiliate._id,
      ownerUserId: affiliate.userId,
      actorUserId: session.user.id,
      code,
    });

    return successResponse(coupon, "Coupon created", 201);
  },
);
