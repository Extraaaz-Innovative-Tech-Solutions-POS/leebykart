import "server-only";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { isValidObjectId, validateBody } from "@/lib/api/validate";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { createAuditContext } from "@/lib/audit";
import {
  AFFILIATE_DECISION_ACTIONS,
  decideOnAffiliate,
} from "@/lib/affiliate/decisions";
import { auditAffiliateDecision, notifyAffiliateDecision } from "@/lib/affiliate/decision-effects";
import { afterResponse } from "@/lib/after-response";

const DecideSchema = z.object({
  action: z.enum(AFFILIATE_DECISION_ACTIONS),
  note: z.string().trim().max(2000).optional(),
});

/**
 * POST /api/admin/affiliates/[id]/decide — approve, reject, suspend, ban or
 * reinstate. Every decision is audit-logged, and the affiliate is told of an
 * approval, a rejection and a suspension (lib/affiliate/decision-effects.ts,
 * shared with the business app's decision).
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:affiliates:decide", preset: "moderate" } },
  async ({ request, session, params }) => {
    if (!isValidObjectId(params.id)) throw new NotFoundError("Affiliate");
    const { action, note } = await validateBody(request, DecideSchema);

    const result = await decideOnAffiliate({
      affiliateId: params.id,
      action,
      note,
      reviewerId: session.user.id,
    });

    const effects = { affiliateId: params.id, action, note, result };
    await auditAffiliateDecision(createAuditContext(request, session), effects);
    afterResponse(() => notifyAffiliateDecision(effects));

    return successResponse({
      status: result.affiliate.status,
      mainCode: result.mainCode?.code,
    });
  },
);
