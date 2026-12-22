/**
 * Affiliate — one row per user who has applied to the cash affiliate program.
 *
 * Deliberately one Affiliate per user (`userId` unique): the program has no
 * sub-affiliate structure (D10 — Bangladesh's Digital Commerce Guidelines
 * 2021 ban multi-level schemes), so there is nothing a second row per user
 * would ever represent. `TrackingCode` and `AffiliateCommission` both point
 * back here rather than duplicating the affiliate's identity.
 *
 * Nothing in Phase 0 sets `status` to anything but `pending` on creation —
 * the application flow and its approval queue are Phase 1 (P1-1).
 */

import mongoose, { Schema, Document, Model, Types } from "mongoose";
import { AFFILIATE_PAYOUT_METHODS } from "@/lib/affiliate/settings";

export const AFFILIATE_STATUS = {
  PENDING: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
  SUSPENDED: "suspended",
  BANNED: "banned",
} as const;
export type AffiliateStatus =
  (typeof AFFILIATE_STATUS)[keyof typeof AFFILIATE_STATUS];

/**
 * `standard` earns the full rate; `coupon_site` (a deal-aggregator site that
 * republishes codes rather than referring its own audience) earns
 * `platformRate * couponSiteRateFactor` instead — see D2 and
 * `getAffiliateSettings`.
 */
export const AFFILIATE_GROUP = {
  STANDARD: "standard",
  COUPON_SITE: "coupon_site",
} as const;
export type AffiliateGroup =
  (typeof AFFILIATE_GROUP)[keyof typeof AFFILIATE_GROUP];

export const AFFILIATE_TAX_STATUS = {
  NOT_SUBMITTED: "not_submitted",
  SUBMITTED: "submitted",
  VERIFIED: "verified",
  REJECTED: "rejected",
} as const;
export type AffiliateTaxStatus =
  (typeof AFFILIATE_TAX_STATUS)[keyof typeof AFFILIATE_TAX_STATUS];

/**
 * Which tax form the country implies (P4-2's spec): TIN or NID for
 * Bangladesh, a W-9 for a US person, W-8BEN for everyone else. The affiliate
 * picks the one that matches `application.country` / `tax.country`; nothing
 * here files it on their behalf.
 */
export const AFFILIATE_TAX_FORM_TYPE = {
  BD_TIN: "bd_tin",
  BD_NID: "bd_nid",
  US_W9: "us_w9",
  INTL_W8BEN: "intl_w8ben",
} as const;
export type AffiliateTaxFormType =
  (typeof AFFILIATE_TAX_FORM_TYPE)[keyof typeof AFFILIATE_TAX_FORM_TYPE];

interface IAffiliateApplication {
  website?: string;
  /**
   * How the applicant promotes: one entry per channel, stored as
   * `"type|url"` (e.g. `"youtube|https://youtube.com/@handle"`) — a plain
   * string so an older reader still sees "free text", encoded by
   * `lib/affiliate/applications.ts` (`encodeAffiliateChannel` /
   * `decodeAffiliateChannel`), which is the one place that knows the shape.
   */
  channels: string[];
  /** Where their audience falls, one of AFFILIATE_AUDIENCE_RANGES. */
  audienceRange?: string;
  /** What they intend to promote and how — shown to the reviewer. */
  plan?: string;
  /** ISO-2 country, for tax and payout-method defaults. */
  country?: string;
  termsVersion?: string;
  acceptedAt?: Date;
}

/**
 * A payout-details change waiting on the confirmation link emailed to the
 * account's own address (P1-4). It never overwrites `payout` until that link
 * is opened — a stolen session alone cannot redirect where the money goes.
 */
interface IAffiliatePendingPayout {
  method?: (typeof AFFILIATE_PAYOUT_METHODS)[number];
  details?: unknown;
  currency?: string;
  /** Only the hash is stored; the raw token lives in the emailed link. */
  tokenHash?: string;
  requestedAt?: Date;
  expiresAt?: Date;
}

interface IAffiliatePayout {
  method?: (typeof AFFILIATE_PAYOUT_METHODS)[number];
  /** Shape depends on `method` — an account number, a bKash number, a PayPal email. */
  details?: unknown;
  currency?: string;
  /** Set only while a change is awaiting confirmation. */
  pending?: IAffiliatePendingPayout;
}

interface IAffiliateTax {
  status: AffiliateTaxStatus;
  formType?: AffiliateTaxFormType;
  /** ISO-2; defaults from `application.country` but may be corrected here. */
  country?: string;
  legalName?: string;
  taxId?: string;
  /** A private-storage key (lib/affiliate/tax-documents.ts) — never a URL. */
  documentKey?: string;
  submittedAt?: Date;
  /** Set by the admin who verified or rejected it. */
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  /** The reason, required on a rejection. */
  note?: string;
}

interface IAffiliateReview {
  by?: Types.ObjectId;
  at?: Date;
  note?: string;
}

export interface IAffiliate extends Document {
  userId: Types.ObjectId;
  status: AffiliateStatus;
  group: AffiliateGroup;
  /** Overrides `platformRate` and every category rate when set. */
  customRate?: number;
  application: IAffiliateApplication;
  payout: IAffiliatePayout;
  tax: IAffiliateTax;
  kycVerifiedAt?: Date;
  review: IAffiliateReview;
  createdAt: Date;
  updatedAt: Date;
}

const AffiliateSchema = new Schema<IAffiliate>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    status: {
      type: String,
      enum: Object.values(AFFILIATE_STATUS),
      default: AFFILIATE_STATUS.PENDING,
    },
    group: {
      type: String,
      enum: Object.values(AFFILIATE_GROUP),
      default: AFFILIATE_GROUP.STANDARD,
    },
    customRate: { type: Number, min: 0, max: 50, default: null },
    application: {
      type: new Schema(
        {
          website: { type: String, trim: true },
          channels: { type: [String], default: [] },
          audienceRange: { type: String, trim: true },
          plan: { type: String, trim: true, maxlength: 2000 },
          country: { type: String, trim: true, uppercase: true },
          termsVersion: { type: String, trim: true },
          acceptedAt: { type: Date },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    payout: {
      type: new Schema(
        {
          method: { type: String, enum: AFFILIATE_PAYOUT_METHODS },
          details: { type: Schema.Types.Mixed },
          currency: { type: String, trim: true, uppercase: true },
          pending: {
            type: new Schema(
              {
                method: { type: String, enum: AFFILIATE_PAYOUT_METHODS },
                details: { type: Schema.Types.Mixed },
                currency: { type: String, trim: true, uppercase: true },
                tokenHash: { type: String },
                requestedAt: { type: Date },
                expiresAt: { type: Date },
              },
              { _id: false },
            ),
          },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    tax: {
      type: new Schema(
        {
          status: {
            type: String,
            enum: Object.values(AFFILIATE_TAX_STATUS),
            default: AFFILIATE_TAX_STATUS.NOT_SUBMITTED,
          },
          formType: { type: String, enum: Object.values(AFFILIATE_TAX_FORM_TYPE) },
          country: { type: String, trim: true, uppercase: true },
          legalName: { type: String, trim: true, maxlength: 200 },
          taxId: { type: String, trim: true, maxlength: 64 },
          documentKey: { type: String, trim: true, maxlength: 512 },
          submittedAt: { type: Date },
          reviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
          reviewedAt: { type: Date },
          note: { type: String, trim: true, maxlength: 2000 },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    kycVerifiedAt: { type: Date },
    review: {
      type: new Schema(
        {
          by: { type: Schema.Types.ObjectId, ref: "User" },
          at: { type: Date },
          note: { type: String, trim: true, maxlength: 2000 },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
  },
  { timestamps: true },
);

// One application per person; the admin approval queue and the affiliate's
// own dashboard both list by status, newest first.
AffiliateSchema.index({ status: 1, createdAt: -1 });
// The payout-details confirmation link (lib/affiliate/payout-details.ts).
// Sparse: most affiliates have no change waiting at any time.
AffiliateSchema.index({ "payout.pending.tokenHash": 1 }, { sparse: true });

export const Affiliate: Model<IAffiliate> =
  mongoose.models.Affiliate ||
  mongoose.model<IAffiliate>("Affiliate", AffiliateSchema);
