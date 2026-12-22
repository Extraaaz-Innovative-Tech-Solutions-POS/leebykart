import "server-only";
import { Types } from "mongoose";
import {
  Affiliate,
  AFFILIATE_STATUS,
  User,
  type AffiliateStatus,
  type IAffiliate,
  type ITrackingCode,
} from "@/models";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { ensureAffiliateMainCode } from "@/lib/affiliate/codes";
import { financeQuery, financeSession, financeTransaction } from "@/lib/finance/transaction";

export const AFFILIATE_DECISION_ACTIONS = [
  "approve",
  "reject",
  "suspend",
  "ban",
  "reinstate",
] as const;
export type AffiliateDecisionAction = (typeof AFFILIATE_DECISION_ACTIONS)[number];

/** The statuses a decision may start from, and where it lands. */
const DECISION_TRANSITIONS: Record<
  AffiliateDecisionAction,
  { from: readonly AffiliateStatus[]; to: AffiliateStatus }
> = {
  approve: { from: [AFFILIATE_STATUS.PENDING], to: AFFILIATE_STATUS.APPROVED },
  reject: { from: [AFFILIATE_STATUS.PENDING], to: AFFILIATE_STATUS.REJECTED },
  suspend: { from: [AFFILIATE_STATUS.APPROVED], to: AFFILIATE_STATUS.SUSPENDED },
  ban: {
    from: [
      AFFILIATE_STATUS.PENDING,
      AFFILIATE_STATUS.APPROVED,
      AFFILIATE_STATUS.SUSPENDED,
    ],
    to: AFFILIATE_STATUS.BANNED,
  },
  // A ban reverses too, or a mistaken one would leave the affiliate locked out
  // for good: the row can't apply again and no other action starts from it.
  // The commissions the ban rejected stay rejected; only new orders earn.
  reinstate: {
    from: [AFFILIATE_STATUS.SUSPENDED, AFFILIATE_STATUS.BANNED],
    to: AFFILIATE_STATUS.APPROVED,
  },
};

export interface AffiliateDecisionResult {
  affiliate: IAffiliate;
  /** Only set on an `approve` that minted (or found) the affiliate's main code. */
  mainCode?: ITrackingCode;
  previousStatus: AffiliateStatus;
}

/**
 * Approve, reject, suspend, ban or reinstate — one state machine, so every
 * admin decision is checked against the same transition table and stamped
 * with the same `review` shape. `approve` additionally mints the affiliate's
 * main tracking code (idempotent: re-approving, or reinstating after a
 * suspension, never creates a second one). `ban` rejects every pending
 * commission in the same transaction as the status change.
 */
export async function decideOnAffiliate(params: {
  affiliateId: string;
  action: AffiliateDecisionAction;
  note?: string;
  reviewerId: string;
}): Promise<AffiliateDecisionResult> {
  if (params.action === "ban" && !financeSession()) {
    return financeTransaction("affiliate:ban", () => decideOnAffiliate(params));
  }
  const affiliate = await financeQuery(Affiliate.findById(params.affiliateId));
  if (!affiliate) throw new NotFoundError("Affiliate");

  const transition = DECISION_TRANSITIONS[params.action];
  if (!transition.from.includes(affiliate.status)) {
    throw new ConflictError(
      `Cannot ${params.action} an affiliate with status "${affiliate.status}".`,
    );
  }

  const note = params.note?.trim() || undefined;
  if (params.action === "reject" && !note) {
    throw new ValidationError({
      note: ["A reason is required to reject an application."],
    });
  }

  const previousStatus = affiliate.status;
  affiliate.status = transition.to;
  affiliate.review = {
    by: new Types.ObjectId(params.reviewerId),
    at: new Date(),
    note,
  };

  let mainCode: ITrackingCode | undefined;
  if (params.action === "approve" || params.action === "reinstate") {
    // `reinstate` also lands on "approved" — ensuring the main code here too
    // (idempotent) means a reinstated affiliate's share link is always ready,
    // not just an approved-from-pending one's.
    const user = await User.findById(affiliate.userId).select("name email").lean();
    mainCode = await ensureAffiliateMainCode({
      affiliateId: affiliate._id,
      ownerUserId: affiliate.userId,
      name: user?.name || user?.email || "AFF",
    });
  }

  await affiliate.save({ session: financeSession() });

  if (params.action === "ban") {
    // The reason is the commission model's enum value, never the admin's note:
    // updateMany skips validators, so a free-text note would land in
    // `rejectedReason` and fail the next save() of that row.
    const { rejectPendingForAffiliate } = await import("@/lib/affiliate/commissions");
    await rejectPendingForAffiliate(String(affiliate._id), "affiliate_banned");
  }

  return { affiliate, mainCode, previousStatus };
}
