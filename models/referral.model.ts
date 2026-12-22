/**
 * Referral — one friend a customer has referred through Refer & Earn.
 *
 * One row per friend, from the moment they are known (a click that became a
 * signed-up account, or a guest order under a referral attribution) through
 * whatever reward they earn. `refereeUserId` is set once the friend has an
 * account (unique — "a person is referred once", D-level rule repeated in the
 * spec's own data model notes); until then `refereeEmailNorm` is how a guest
 * order's Referral is found again at `claimGuestCustomerData` time.
 */

import mongoose, { Schema, Document, Model, Types } from "mongoose";

export const REFERRAL_STATUS = {
  SIGNED_UP: "signed_up",
  ORDERED: "ordered",
  PENDING: "pending",
  REWARDED: "rewarded",
  REJECTED: "rejected",
  EXPIRED: "expired",
  // A reward an admin took back after it landed (`revokeReferralReward`).
  REVOKED: "revoked",
} as const;
export type ReferralStatus = (typeof REFERRAL_STATUS)[keyof typeof REFERRAL_STATUS];

export const REFERRAL_FRAUD_DECISION = {
  AUTO: "auto",
  REVIEW: "review",
  DENY: "deny",
} as const;
export type ReferralFraudDecision =
  (typeof REFERRAL_FRAUD_DECISION)[keyof typeof REFERRAL_FRAUD_DECISION];

export const REFERRAL_REWARD_TYPE = {
  STORE_CREDIT: "store_credit",
  POINTS: "points",
} as const;
export type ReferralRewardType =
  (typeof REFERRAL_REWARD_TYPE)[keyof typeof REFERRAL_REWARD_TYPE];

export interface IReferralFraud {
  score?: number;
  signals?: string[];
  decision?: ReferralFraudDecision;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  /** The reviewer's note on an approve/deny from the Referrals queue (P2-2). */
  note?: string;
}

export interface IReferralReward {
  type?: ReferralRewardType;
  amount?: number;
  currency?: string;
  storeCreditTxId?: Types.ObjectId;
  loyaltyTxId?: Types.ObjectId;
  issuedAt?: Date;
}

export interface IReferral extends Document {
  referrerUserId: Types.ObjectId;
  trackingCodeId: Types.ObjectId;
  /** Set once the friend has an account — absent while only `refereeEmailNorm` is known. */
  refereeUserId?: Types.ObjectId;
  /** `normalizeGuestEmail`'d — how a guest order's row is found at claim time. */
  refereeEmailNorm?: string;
  refereePhoneNorm?: string;
  /** The friend's single-use discount — see `models/coupon.model.ts`. */
  couponId?: Types.ObjectId;
  /** The friend's first order, once it exists. */
  orderId?: Types.ObjectId;
  status: ReferralStatus;
  fraud?: IReferralFraud;
  reward?: IReferralReward;
  /** When a `pending` reward may be released — the same hold as loyalty/commission. */
  holdUntil?: Date;
  lastRewardCheckAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ReferralFraudSchema = new Schema<IReferralFraud>(
  {
    score: { type: Number, min: 0, max: 100 },
    signals: { type: [String], default: undefined },
    decision: { type: String, enum: Object.values(REFERRAL_FRAUD_DECISION) },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
    reviewedAt: { type: Date },
    note: { type: String, maxlength: 500 },
  },
  { _id: false },
);

const ReferralRewardSchema = new Schema<IReferralReward>(
  {
    type: { type: String, enum: Object.values(REFERRAL_REWARD_TYPE) },
    amount: { type: Number, min: 0 },
    currency: { type: String, uppercase: true },
    storeCreditTxId: { type: Schema.Types.ObjectId },
    loyaltyTxId: { type: Schema.Types.ObjectId },
    issuedAt: { type: Date },
  },
  { _id: false },
);

const ReferralSchema = new Schema<IReferral>(
  {
    referrerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    trackingCodeId: { type: Schema.Types.ObjectId, ref: "TrackingCode", required: true },
    refereeUserId: { type: Schema.Types.ObjectId, ref: "User" },
    refereeEmailNorm: { type: String, lowercase: true, trim: true },
    refereePhoneNorm: { type: String, trim: true },
    couponId: { type: Schema.Types.ObjectId, ref: "Coupon" },
    orderId: { type: Schema.Types.ObjectId, ref: "Order" },
    status: {
      type: String,
      enum: Object.values(REFERRAL_STATUS),
      default: REFERRAL_STATUS.SIGNED_UP,
    },
    fraud: { type: ReferralFraudSchema, default: undefined },
    reward: { type: ReferralRewardSchema, default: undefined },
    holdUntil: { type: Date },
    lastRewardCheckAt: { type: Date },
  },
  { timestamps: true },
);

// "A person is referred once" — enforced here, not just at the application
// level: a unique index with a partial filter so many documents may still
// have no `refereeUserId` at all (every guest-order row, until claimed).
ReferralSchema.index(
  { refereeUserId: 1 },
  { unique: true, partialFilterExpression: { refereeUserId: { $exists: true } } },
);
// A referrer's own friends list and the stats strip's per-status counts.
ReferralSchema.index({ referrerUserId: 1, status: 1 });
// How `claimGuestCustomerData` finds a guest order's row to bind.
ReferralSchema.index({ refereeEmailNorm: 1 });
ReferralSchema.index({ status: 1, "fraud.decision": 1, lastRewardCheckAt: 1, _id: 1 });
ReferralSchema.index({ status: 1, couponId: 1 });

export const Referral: Model<IReferral> =
  mongoose.models.Referral || mongoose.model<IReferral>("Referral", ReferralSchema);
