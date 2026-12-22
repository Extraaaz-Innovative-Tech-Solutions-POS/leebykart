import "server-only";
import { User } from "@/models";
import type { AuditAction } from "@/models/audit-log.model";
import { audit, type AuditContext } from "@/lib/audit";
import type { AffiliateDecisionAction, AffiliateDecisionResult } from "@/lib/affiliate/decisions";
import { affiliateShareLink } from "@/lib/affiliate/links";
import {
  notifyAffiliateApplicationApproved,
  notifyAffiliateApplicationRejected,
  notifyAffiliateSuspended,
} from "@/lib/notifications/notifications";

const AUDIT_ACTION_OF: Record<AffiliateDecisionAction, AuditAction> = {
  approve: "APPROVAL",
  reject: "REJECTION",
  suspend: "SUSPENSION",
  ban: "STATUS_CHANGE",
  reinstate: "STATUS_CHANGE",
};

/**
 * What a decision on an affiliate leaves behind, whoever made it: the
 * activity-log entry, then the affiliate's email. The website's
 * POST /api/admin/affiliates/[id]/decide and the business app's
 * POST /affiliates/{id}/decision call these after `decideOnAffiliate`, each
 * with its own audit context.
 */
export async function auditAffiliateDecision(
  context: AuditContext,
  params: {
    affiliateId: string;
    action: AffiliateDecisionAction;
    note?: string;
    result: AffiliateDecisionResult;
  },
): Promise<void> {
  const { affiliateId, action, note, result } = params;
  const applicant = await User.findById(result.affiliate.userId).select("name email").lean();
  await audit(context, {
    action: AUDIT_ACTION_OF[action],
    resource: "affiliate",
    resourceId: affiliateId,
    resourceName: applicant?.name || applicant?.email,
    changes: {
      before: { status: result.previousStatus },
      after: { status: result.affiliate.status },
      summary: `Affiliate ${action}${note ? `: ${note}` : ""}`,
    },
    metadata: note ? { note } : undefined,
  });
}

/**
 * The affiliate is told of an approval, a rejection and a suspension
 * (Settings → Notifications → Affiliates). A ban and a reinstatement are not:
 * the spec's notification list names neither, and a ban is rarely one a
 * store wants explained to the person it was issued against.
 */
export function notifyAffiliateDecision(params: {
  affiliateId: string;
  action: AffiliateDecisionAction;
  note?: string;
  result: AffiliateDecisionResult;
}): Promise<unknown> {
  const { affiliateId, action, note, result } = params;
  const userId = String(result.affiliate.userId);
  const decidedAt = result.affiliate.review?.at || new Date();
  if (action === "approve" && result.mainCode) {
    return notifyAffiliateApplicationApproved({
      affiliateId,
      userId,
      code: result.mainCode.code,
      shareUrl: affiliateShareLink(result.mainCode.code),
      decidedAt,
    });
  }
  if (action === "reject") {
    return notifyAffiliateApplicationRejected({ affiliateId, userId, reason: note, decidedAt });
  }
  if (action === "suspend") {
    return notifyAffiliateSuspended({ affiliateId, userId, reason: note, decidedAt });
  }
  return Promise.resolve();
}
