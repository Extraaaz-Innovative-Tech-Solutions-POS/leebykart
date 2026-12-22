import {
  AFFILIATE_REASONS,
  AffiliateDecisionRequest,
  AffiliateDetail,
} from "@/contracts/mobile/biz/v1/affiliates";
import { BIZ_ACCESS } from "@/lib/api-core/biz/access";
import { bizAppAuditContext } from "@/lib/api-core/biz/audit-context";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineBizRoute } from "@/lib/api-core/registry";
import { ConflictError, NotFoundError } from "@/lib/api/errors";
import { auditAffiliateDecision, notifyAffiliateDecision } from "@/lib/affiliate/decision-effects";
import { decideOnAffiliate } from "@/lib/affiliate/decisions";
import { connectDB } from "@/lib/db";
import { readAffiliate } from "./detail";
import { requireAffiliateProgram } from "./read";

const OBJECT_ID = /^[a-f\d]{24}$/i;

/**
 * POST /affiliates/{id}/decision: approve or reject an application, suspend
 * or reinstate an affiliate, with everything the website's decision does
 * (`decideOnAffiliate`, then lib/affiliate/decision-effects.ts), answered
 * with the affiliate afterwards. A decision the affiliate's status no longer
 * allows (someone decided first) is 409 `ALREADY_DECIDED`.
 */
export const affiliateDecideRoute = defineBizRoute({
  id: "affiliates.decide",
  method: "POST",
  path: "/affiliates/{id}/decision",
  auth: "user",
  ...BIZ_ACCESS.REVIEW_AFFILIATES,
  cache: { kind: "private" },
  rateLimit: { bucket: "biz:affiliates:decide", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  input: AffiliateDecisionRequest,
  output: AffiliateDetail,
  reasons: { values: AFFILIATE_REASONS },
  handler: async ({ input, params, session, workspace, client, requestId, locale, defer }) => {
    const note = input.note?.trim() || undefined;
    if (input.decision === "reject" && !note) {
      throw new MobileApiError(400, "VALIDATION_ERROR", "A rejection needs a note the applicant is told.", {
        reason: "NOTE_REQUIRED",
        errors: { note: ["Say why, so the applicant knows what to change."] },
      });
    }
    if (!OBJECT_ID.test(params.id)) throw new MobileApiError(404, "NOT_FOUND", "Affiliate not found.");
    await connectDB();
    await requireAffiliateProgram();

    let result: Awaited<ReturnType<typeof decideOnAffiliate>>;
    try {
      result = await decideOnAffiliate({
        affiliateId: params.id,
        action: input.decision,
        note,
        reviewerId: session.user.id,
      });
    } catch (error) {
      if (error instanceof NotFoundError) throw new MobileApiError(404, "NOT_FOUND", "Affiliate not found.");
      if (error instanceof ConflictError) {
        throw new MobileApiError(409, "CONFLICT", "This affiliate was decided on meanwhile.", {
          reason: "ALREADY_DECIDED",
        });
      }
      throw error;
    }

    const effects = { affiliateId: params.id, action: input.decision, note, result };
    await auditAffiliateDecision(
      bizAppAuditContext({
        session,
        client,
        requestId,
        locale,
        method: "POST",
        path: `/affiliates/${params.id}/decision`,
      }),
      effects,
    );
    defer(() => notifyAffiliateDecision(effects));
    return readAffiliate(params.id, workspace);
  },
});
