import "server-only";
import { Types } from "mongoose";
import { Referral, REFERRAL_STATUS, REFERRAL_FRAUD_DECISION, type IReferral } from "@/models";
import { NotFoundError, ConflictError } from "@/lib/api/errors";
import { financeQuery, financeSession, financeTransaction } from "@/lib/finance/transaction";
import { releaseReferralReservation } from "@/lib/referral/reward-guard";

export const REFERRAL_FRAUD_DECISION_ACTIONS = ["approve", "deny"] as const;
export type ReferralFraudDecisionAction = (typeof REFERRAL_FRAUD_DECISION_ACTIONS)[number];

export interface ReferralFraudDecisionResult {
  referral: IReferral;
  previousDecision?: string;
}

/**
 * The Referrals review queue's approve/deny action, for a row the fraud
 * score put at `review`. "Approve" clears it to `auto` — the exact value an
 * algorithmic score below `denyAt` would have produced, so P2-3's release
 * check only ever needs `fraud.decision === "auto"` to cover both an
 * automatic clearance and a human one; there is no separate "approved"
 * value on the model (see `models/referral.model.ts`'s
 * `REFERRAL_FRAUD_DECISION`, unchanged by this session on purpose). "Deny"
 * moves it to `deny` and rejects the Referral outright, so it can never be
 * released — unless it was already rewarded or had already expired, which
 * this action refuses rather than silently reversing (a rewarded referral's
 * clawback is P2-3's admin-revoke feature, a different action from this
 * one).
 */
export async function decideOnReferralFraud(params: {
  referralId: string;
  action: ReferralFraudDecisionAction;
  note?: string;
  reviewerId: string;
}): Promise<ReferralFraudDecisionResult> {
  if (!financeSession()) return financeTransaction("referral:decide", () => decideOnReferralFraud(params));
  const referral = await financeQuery(Referral.findById(params.referralId));
  if (!referral) throw new NotFoundError("Referral");

  if (
    referral.status === REFERRAL_STATUS.REWARDED ||
    referral.status === REFERRAL_STATUS.EXPIRED ||
    referral.status === REFERRAL_STATUS.REVOKED
  ) {
    throw new ConflictError(`Cannot decide a referral with status "${referral.status}".`);
  }

  const previousDecision = referral.fraud?.decision;
  const note = params.note?.trim() || undefined;

  referral.fraud = {
    score: referral.fraud?.score,
    signals: referral.fraud?.signals,
    decision: params.action === "approve" ? REFERRAL_FRAUD_DECISION.AUTO : REFERRAL_FRAUD_DECISION.DENY,
    reviewedBy: new Types.ObjectId(params.reviewerId),
    reviewedAt: new Date(),
    note,
  };

  if (params.action === "deny") {
    referral.status = REFERRAL_STATUS.REJECTED;
  }

  await referral.save({ session: financeSession() });
  if (params.action === "deny") await releaseReferralReservation(referral.referrerUserId, referral._id as Types.ObjectId);
  return { referral, previousDecision };
}
