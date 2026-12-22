import "server-only";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { isValidObjectId, validateBody } from "@/lib/api/validate";
import { NotFoundError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { createAuditContext, audit } from "@/lib/audit";
import { revokeReferralReward } from "@/lib/referral/rewards";
import { Referral } from "@/models";

const RevokeSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

/**
 * POST /api/admin/affiliates/referrals/[id]/revoke — claws back an
 * already-`rewarded` referral (P2-3): the unspent part of its store credit,
 * or a signed points adjustment. No automatic reversal of what was already
 * spent — see `revokeReferralReward`'s own doc comment. Audit-logged with
 * the same `resource: "referral"` the decide route uses.
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:affiliates:referrals:revoke", preset: "moderate" } },
  async ({ request, session, params }) => {
    if (!isValidObjectId(params.id)) throw new NotFoundError("Referral");
    const { note } = await validateBody(request, RevokeSchema);

    const before = await Referral.findById(params.id).select("reward status").lean();
    const referral = await revokeReferralReward(params.id, {
      reviewedBy: session.user.id,
      note,
    });

    await audit(createAuditContext(request, session), {
      action: "REVOKE",
      resource: "referral",
      resourceId: params.id,
      changes: {
        before: { reward: before?.reward },
        after: { reward: referral.reward, status: referral.status },
        summary: `Referral reward revoked${note ? `: ${note}` : ""}`,
      },
      metadata: note ? { note } : undefined,
    });

    return successResponse({ status: referral.status, reward: referral.reward });
  },
);
