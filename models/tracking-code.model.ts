/**
 * TrackingCode — the one thing a `/r/{code}` link or a `?ref=` query names.
 *
 * Affiliate links and referral links share this collection rather than two
 * similar ones: both are "a code that attributes a click to a person",
 * differing only in `program` and in which document `affiliateId` points at.
 * A single namespace also makes `isTrackingCodeAvailable` simple — one
 * collection, plus Coupon, is everywhere a human-typed code has to be
 * checked for collisions (see lib/affiliate/codes.ts).
 */

import mongoose, { Schema, Document, Model, Types } from "mongoose";

export const TRACKING_CODE_PROGRAM = {
  AFFILIATE: "affiliate",
  REFERRAL: "referral",
} as const;
export type TrackingCodeProgram =
  (typeof TRACKING_CODE_PROGRAM)[keyof typeof TRACKING_CODE_PROGRAM];

export const TRACKING_CODE_STATUS = {
  ACTIVE: "active",
  DISABLED: "disabled",
} as const;
export type TrackingCodeStatus =
  (typeof TRACKING_CODE_STATUS)[keyof typeof TRACKING_CODE_STATUS];

export interface ITrackingCode extends Document {
  /** Uppercase, 3-20 chars, A-Z 0-9 and hyphens only inside — see lib/affiliate/codes.ts. */
  code: string;
  program: TrackingCodeProgram;
  /** The person this code credits — an affiliate or a referring customer. */
  ownerUserId: Types.ObjectId;
  /** Set when `program` is "affiliate"; absent for a referral code. */
  affiliateId?: Types.ObjectId;
  /**
   * The one code `approve` mints automatically — never disabled by the
   * affiliate themselves, never counted against their 5-campaign-code limit
   * (lib/affiliate/codes.ts). Exactly one per affiliate; everything else they
   * hold is a campaign code.
   */
  isMain?: boolean;
  /** The owner's own name for it, shown back to them — never shown to a buyer. */
  label?: string;
  status: TrackingCodeStatus;
  createdAt: Date;
  updatedAt: Date;
}

const TrackingCodeSchema = new Schema<ITrackingCode>(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      minlength: 3,
      maxlength: 20,
    },
    program: {
      type: String,
      enum: Object.values(TRACKING_CODE_PROGRAM),
      required: true,
    },
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    affiliateId: { type: Schema.Types.ObjectId, ref: "Affiliate", default: null },
    isMain: { type: Boolean, default: false },
    label: { type: String, trim: true, maxlength: 80 },
    status: {
      type: String,
      enum: Object.values(TRACKING_CODE_STATUS),
      default: TRACKING_CODE_STATUS.ACTIVE,
    },
  },
  { timestamps: true },
);

// An owner's own codes list (the affiliate dashboard, Phase 1) and the one
// place that must know whether a user already holds a code in a program.
TrackingCodeSchema.index({ ownerUserId: 1, program: 1 });
// Affiliates may own several links; Refer & Earn mints one code per owner.
TrackingCodeSchema.index({ ownerUserId: 1 }, {
  name: "referral_owner_unique", unique: true,
  partialFilterExpression: { program: TRACKING_CODE_PROGRAM.REFERRAL },
});

export const TrackingCode: Model<ITrackingCode> =
  mongoose.models.TrackingCode ||
  mongoose.model<ITrackingCode>("TrackingCode", TrackingCodeSchema);
