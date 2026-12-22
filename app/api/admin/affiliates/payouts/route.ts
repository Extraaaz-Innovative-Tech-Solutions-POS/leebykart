import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { successResponse, paginatedResponse } from "@/lib/api/response";
import { parsePageLimit } from "@/lib/api/list-query";
import { connectDB } from "@/lib/db";
import { AffiliatePayout, AFFILIATE_PAYOUT_STATUSES } from "@/models/affiliate-payout.model";
import { Affiliate } from "@/models";
import { createAffiliatePayoutDraft } from "@/lib/affiliate/payouts";
import { maskPayoutDetails } from "@/lib/affiliate/payout-details";
import { mutationKey } from "@/lib/finance/operations";
import { isAdminHolding } from "@/lib/access/team-route-guard";
import { ADMIN_AREA_PERMISSIONS } from "@/config/team-permissions.config";
import { ValidationError } from "@/lib/api/errors";

const CreateDraftSchema = z.object({
  affiliateId: z.string().max(64),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  requestKey: z.string().min(8).max(160).optional(),
});

/** Drafts, processing and paid — the admin Payouts tab's list (P1-3's slot). */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:affiliate-payouts:list", preset: "lenient" } },
  async ({ request, session }) => {
    const { searchParams } = new URL(request.url);
    const status = (searchParams.get("status") || "all").trim();
    const affiliateId = (searchParams.get("affiliateId") || "").trim();
    const { page, limit } = parsePageLimit(searchParams, { defaultLimit: 20, maxLimit: 100 });

    await connectDB();
    const filter: Record<string, unknown> = {};
    if (status !== "all" && (AFFILIATE_PAYOUT_STATUSES as readonly string[]).includes(status)) filter.status = status;
    if (affiliateId) filter.affiliateId = affiliateId;

    const [rows, total] = await Promise.all([
      AffiliatePayout.find(filter)
        .populate("affiliateId", "userId")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AffiliatePayout.countDocuments(filter),
    ]);

    const canSeeUnmasked = await isAdminHolding(session.user, [ADMIN_AREA_PERMISSIONS.MANAGE_PAYOUTS]);
    const items = rows.map((row) => ({
      ...row,
      payeeSnapshot: canSeeUnmasked
        ? row.payeeSnapshot
        : { ...row.payeeSnapshot, details: maskPayoutDetails(row.payeeSnapshot?.details) },
    }));

    return paginatedResponse(items, page, limit, total);
  },
);

/** A draft is also drawn up by the daily cron (app/api/cron/affiliate-payouts); this is the admin's own "Create draft" action. */
export const POST = withApi(
  { auth: "admin", rateLimit: { action: "admin:affiliate-payouts:create", preset: "moderate" } },
  async ({ request, session }) => {
    const body = await validateBody(request, CreateDraftSchema);
    await connectDB();
    const affiliate = await Affiliate.findById(body.affiliateId).select("_id").lean();
    if (!affiliate) throw new ValidationError("Affiliate not found");
    const outcome = await createAffiliatePayoutDraft({
      affiliateId: body.affiliateId,
      currency: body.currency,
      actorId: session.user.id,
      requestKey: mutationKey(request, body.requestKey),
    });
    return successResponse(
      { ...outcome.data, operationId: outcome.operationId, bookkeepingState: outcome.bookkeepingState },
      "Payout drafted",
      outcome.bookkeepingState === "complete" ? 201 : 202,
    );
  },
);
