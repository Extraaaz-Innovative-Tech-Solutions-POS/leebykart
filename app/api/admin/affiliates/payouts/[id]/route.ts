import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { validateBody, isValidObjectId } from "@/lib/api/validate";
import { successResponse, notFoundResponse } from "@/lib/api/response";
import { connectDB } from "@/lib/db";
import { AffiliatePayout, AFFILIATE_PAYOUT_PAID_FROM, AFFILIATE_PAYOUT_STATUSES } from "@/models/affiliate-payout.model";
import {
  updateAffiliatePayout,
  affiliatePayoutUpdateAction,
} from "@/lib/affiliate/payouts";
import { maskPayoutDetails } from "@/lib/affiliate/payout-details";
import { mutationKey, expectedVersion, replayFinanceRequest } from "@/lib/finance/operations";
import { createAuditContext } from "@/lib/audit";
import { isAdminHolding } from "@/lib/access/team-route-guard";
import { ADMIN_AREA_PERMISSIONS } from "@/config/team-permissions.config";

const PayoutUpdateSchema = z.object({
  status: z.enum(AFFILIATE_PAYOUT_STATUSES).optional(),
  note: z.string().max(2000).optional(),
  paidFrom: z.enum([...AFFILIATE_PAYOUT_PAID_FROM, ""]).optional(),
  reference: z.string().trim().max(120).optional(),
  reversedAt: z.string().max(40).optional(),
  expectedVersion: z.number().int().min(0).optional(),
  requestKey: z.string().min(8).max(160).optional(),
});

/** The one payout a record dialog opens on — unmasked only for a payouts-manage caller. */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:affiliate-payouts:read", preset: "lenient" } },
  async ({ params, session }) => {
    const { id } = params;
    if (!isValidObjectId(id)) return notFoundResponse("Payout");
    await connectDB();
    const payout = await AffiliatePayout.findById(id).populate("affiliateId", "userId payout.currency").lean();
    if (!payout) return notFoundResponse("Payout");
    const canSeeUnmasked = await isAdminHolding(session.user, [ADMIN_AREA_PERMISSIONS.MANAGE_PAYOUTS]);
    return successResponse({
      ...payout,
      payeeSnapshot: canSeeUnmasked
        ? payout.payeeSnapshot
        : { ...payout.payeeSnapshot, details: maskPayoutDetails(payout.payeeSnapshot?.details) },
    });
  },
);

export const PUT = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:affiliate-payouts:update", preset: "moderate" } },
  async ({ request, params, session }) => {
    if (!isValidObjectId(params.id)) return notFoundResponse("Payout");
    const body = await validateBody(request, PayoutUpdateSchema);
    await connectDB();
    const requestKey = mutationKey(request, body.requestKey);
    const replay = await replayFinanceRequest<{ version: number }>({
      action: affiliatePayoutUpdateAction(params.id),
      actorId: session.user.id,
      requestKey,
      fingerprint: (saved) => ({
        status: body.status,
        note: body.note,
        paidFrom: body.paidFrom,
        reference: body.reference,
        reversedAt: body.reversedAt,
        version: expectedVersion(request, saved.version - 1, body.expectedVersion),
      }),
    });
    if (replay) {
      return successResponse(
        { ...replay.data, operationId: replay.operationId, bookkeepingState: replay.bookkeepingState },
        "Payout updated",
        replay.bookkeepingState === "complete" ? 200 : 202,
      );
    }
    const current = await AffiliatePayout.findById(params.id).select("version").lean<{ version?: number } | null>();
    const outcome = await updateAffiliatePayout({
      ...body,
      id: params.id,
      actorId: session.user.id,
      requestKey,
      expectedVersion: expectedVersion(request, current?.version ?? 0, body.expectedVersion),
      auditContext: createAuditContext(request, session),
    });
    return successResponse(
      { ...outcome.data, operationId: outcome.operationId, bookkeepingState: outcome.bookkeepingState },
      "Payout updated",
      outcome.bookkeepingState === "complete" ? 200 : 202,
    );
  },
);
