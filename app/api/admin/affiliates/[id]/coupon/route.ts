import * as z from "zod";
import { Affiliate, AFFILIATE_STATUS } from "@/models";
import { connectDB } from "@/lib/db";
import { withApi } from "@/lib/api/handler";
import { validateBody, isValidObjectId } from "@/lib/api/validate";
import { notFoundResponse, successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { auditCreate, auditUpdate, createAuditContext } from "@/lib/audit";
import {
  createAffiliateCoupon,
  disableAffiliateCoupon,
} from "@/lib/affiliate/affiliate-coupons";

type RouteParams = { id: string };

const CreateSchema = z.object({
  code: z.string().trim().min(3).max(20).optional(),
});

/**
 * POST /api/admin/affiliates/[id]/coupon — the admin's own way to make the
 * affiliate's personal coupon (the affiliate can also do this themselves
 * from `/account/affiliate`; `createAffiliateCoupon` is the one place either
 * side goes through).
 */
export const POST = withApi<RouteParams>(
  { auth: "admin", rateLimit: { action: "admin:affiliates:coupon:create", preset: "moderate" } },
  async ({ request, params, session }) => {
    const { id } = params;
    if (!isValidObjectId(id)) return notFoundResponse("Affiliate");
    const { code } = await validateBody(request, CreateSchema);

    await connectDB();
    const affiliate = await Affiliate.findById(id).lean();
    if (!affiliate) return notFoundResponse("Affiliate");
    if (affiliate.status !== AFFILIATE_STATUS.APPROVED) {
      throw new ValidationError("Only an approved affiliate can have a coupon code.");
    }

    const coupon = await createAffiliateCoupon({
      affiliateId: affiliate._id,
      ownerUserId: affiliate.userId,
      actorUserId: session.user.id,
      code,
    });

    const audit = createAuditContext(request, session);
    await auditCreate(audit, "affiliate", id, { coupon });

    return successResponse(coupon, "Coupon created", 201);
  },
);

/** DELETE /api/admin/affiliates/[id]/coupon — disables it; the admin's action alone. */
export const DELETE = withApi<RouteParams>(
  { auth: "admin", rateLimit: { action: "admin:affiliates:coupon:disable", preset: "moderate" } },
  async ({ request, params, session }) => {
    const { id } = params;
    if (!isValidObjectId(id)) return notFoundResponse("Affiliate");

    await connectDB();
    const affiliate = await Affiliate.findById(id).lean();
    if (!affiliate) return notFoundResponse("Affiliate");

    await disableAffiliateCoupon(affiliate._id);

    const audit = createAuditContext(request, session);
    await auditUpdate(audit, "affiliate", id, { coupon: "active" }, { coupon: "disabled" });

    return successResponse({ disabled: true });
  },
);
