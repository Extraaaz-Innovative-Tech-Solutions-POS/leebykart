import * as z from "zod";
import { Affiliate } from "@/models";
import { connectDB } from "@/lib/db";
import { withApi } from "@/lib/api/handler";
import { validateBody, isValidObjectId } from "@/lib/api/validate";
import { notFoundResponse, successResponse } from "@/lib/api/response";
import { auditUpdate, createAuditContext } from "@/lib/audit";

type RouteParams = { id: string };

const RateSchema = z.object({
  /** `null` clears the override, falling back to the platform/category rate. */
  customRate: z.number().min(0).max(50).nullable(),
});

/**
 * PATCH /api/admin/affiliates/[id]/rate
 *
 * Separate from P1-1's `decide` endpoint (approve/reject/suspend/ban/
 * reinstate): this never changes `status`, only the override P1-2's
 * commission engine reads before the platform or category rate.
 */
export const PATCH = withApi<RouteParams>(
  { auth: "admin", rateLimit: { action: "admin:affiliates:rate", preset: "moderate" } },
  async ({ request, params, session }) => {
    const { id } = params;
    if (!isValidObjectId(id)) return notFoundResponse("Affiliate");
    const { customRate } = await validateBody(request, RateSchema);

    await connectDB();
    const before = await Affiliate.findById(id).lean();
    if (!before) return notFoundResponse("Affiliate");

    const affiliate = await Affiliate.findByIdAndUpdate(
      id,
      { customRate },
      { new: true },
    ).lean();
    if (!affiliate) return notFoundResponse("Affiliate");

    const audit = createAuditContext(request, session);
    await auditUpdate(
      audit,
      "affiliate",
      id,
      before as unknown as Record<string, unknown>,
      affiliate as unknown as Record<string, unknown>,
    );

    return successResponse({ _id: String(affiliate._id), customRate: affiliate.customRate ?? null });
  },
);
