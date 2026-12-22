import "server-only";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { isValidObjectId, validateBody } from "@/lib/api/validate";
import { NotFoundError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import type { AuditAction } from "@/models/audit-log.model";
import { createAuditContext, audit } from "@/lib/audit";
import {
  REFERRAL_FRAUD_DECISION_ACTIONS,
  decideOnReferralFraud,
} from "@/lib/referral/decisions";

const DecideSchema = z.object({
  action: z.enum(REFERRAL_FRAUD_DECISION_ACTIONS),
  note: z.string().trim().max(500).optional(),
});

const AUDIT_ACTION_OF: Record<(typeof REFERRAL_FRAUD_DECISION_ACTIONS)[number], AuditAction> = {
  approve: "APPROVAL",
  deny: "REJECTION",
};

/**
 * POST /api/admin/affiliates/referrals/[id]/decide — approve or deny a
 * referral the fraud score put at "review". Every decision is audit-logged;
 * unlike the affiliate application decide route, nothing is emailed here —
 * the spec's own list of what the referrer is told by email is limited to
 * "you got a reward" and "the friend's order was refunded" (P2-3's job),
 * not "a human reviewed your referral".
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:affiliates:referrals:decide", preset: "moderate" } },
  async ({ request, session, params }) => {
    if (!isValidObjectId(params.id)) throw new NotFoundError("Referral");
    const { action, note } = await validateBody(request, DecideSchema);

    const result = await decideOnReferralFraud({
      referralId: params.id,
      action,
      note,
      reviewerId: session.user.id,
    });

    await audit(createAuditContext(request, session), {
      action: AUDIT_ACTION_OF[action],
      resource: "referral",
      resourceId: params.id,
      changes: {
        before: { decision: result.previousDecision },
        after: { decision: result.referral.fraud?.decision, status: result.referral.status },
        summary: `Referral ${action}${note ? `: ${note}` : ""}`,
      },
      metadata: note ? { note } : undefined,
    });

    return successResponse({
      decision: result.referral.fraud?.decision,
      status: result.referral.status,
    });
  },
);
