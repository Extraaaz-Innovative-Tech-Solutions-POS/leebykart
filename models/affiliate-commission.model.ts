/**
 * AffiliateCommission — one row per consignment (sub-order) of an order an
 * affiliate's link or coupon is attributed to (P1-2).
 *
 * `originalPlatformAmount` and `originalVendorAmount` freeze the amounts
 * after the order cap and currency rounding. Refunds scale these snapshots;
 * the display rates cannot reconstruct a capped amount. `baseAmount` and the
 * rates are also frozen. `amount` is the one
 * mutable money figure — the row's current, post-refund commission — and
 * `postedAmount` is what the ledger has actually been told so far; outside a
 * failed write the two are always equal once a sync settles.
 *
 * `approvalPostings` freezes the exact ledger legs the approval wrote (the
 * same `settlementPostings` idea `Payout` uses), so the reconcile sweep can
 * replay them idempotently without re-deriving the approved amount from
 * whatever `amount` has since become. Every later adjustment's own posting is
 * replayed the same way, from its own `events[]` entry.
 */

import mongoose, { Schema, Document, Model, Types } from "mongoose";
import { LEDGER_BOOK, type LedgerBook } from "@/lib/finance/accounts";

export const AFFILIATE_COMMISSION_STATUS = {
  PENDING: "pending",
  APPROVED: "approved",
  PAID: "paid",
  REVERSED: "reversed",
  REJECTED: "rejected",
} as const;
export type AffiliateCommissionStatus =
  (typeof AFFILIATE_COMMISSION_STATUS)[keyof typeof AFFILIATE_COMMISSION_STATUS];

export const AFFILIATE_COMMISSION_REJECTED_REASON = {
  OWN_PRODUCTS: "own_products",
  AFFILIATE_SUSPENDED: "affiliate_suspended",
  AFFILIATE_NOT_APPROVED: "affiliate_not_approved",
  /** P1-1's ban, through `rejectPendingForAffiliate`. */
  AFFILIATE_BANNED: "affiliate_banned",
} as const;
export type AffiliateCommissionRejectedReason =
  (typeof AFFILIATE_COMMISSION_REJECTED_REASON)[keyof typeof AFFILIATE_COMMISSION_REJECTED_REASON];

export const AFFILIATE_COMMISSION_EVENT_KIND = {
  CREATED: "created",
  REJECTED: "rejected",
  APPROVED: "approved",
  REVERSED: "reversed",
  ADJUSTED: "adjusted",
  /** The vendor-funded share's own adjustment (P3-2) — see `vendorAmount`. */
  VENDOR_ADJUSTED: "vendor_adjusted",
  PENDING_AGAIN: "pending_again",
} as const;
export type AffiliateCommissionEventKind =
  (typeof AFFILIATE_COMMISSION_EVENT_KIND)[keyof typeof AFFILIATE_COMMISSION_EVENT_KIND];

/** One frozen ledger leg, replayed idempotently by the reconcile sweep. */
export interface IAffiliateCommissionPosting {
  date: Date;
  debit: string;
  credit: string;
  amount: number;
  key: string;
  note?: string;
}

const AffiliateCommissionPostingSchema = new Schema<IAffiliateCommissionPosting>(
  {
    date: { type: Date, required: true },
    debit: { type: String, required: true },
    credit: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    key: { type: String, required: true },
    note: { type: String },
  },
  { _id: false },
);

/** One change this row has been through — the history the reconcile sweep replays. */
export interface IAffiliateCommissionEvent {
  at: Date;
  kind: AffiliateCommissionEventKind;
  /** The signed ledger delta this event posted, when it posted one. */
  delta?: number;
  /** The ledger posting key this event wrote, when it wrote one. */
  key?: string;
  note?: string;
}

const AffiliateCommissionEventSchema = new Schema<IAffiliateCommissionEvent>(
  {
    at: { type: Date, required: true },
    kind: { type: String, enum: Object.values(AFFILIATE_COMMISSION_EVENT_KIND), required: true },
    delta: { type: Number },
    key: { type: String },
    note: { type: String },
  },
  { _id: false },
);

export interface IAffiliateCommission extends Document {
  affiliateId: Types.ObjectId;
  orderId: Types.ObjectId;
  subOrderId: Types.ObjectId;
  vendorId: Types.ObjectId;
  /** The store's own sale ("own") or a marketplace vendor's ("marketplace"). */
  book: LedgerBook;
  currency: string;
  /** Frozen at creation — `rewardableAmount(order, { vendorId })` at the time. */
  baseAmount: number;
  /** How much of `baseAmount` is refunded as of the last sync — display only. */
  refundedBase: number;
  /** Frozen weighted rate (%) the platform funds — Phase 1 is 100% of `amount`. */
  platformRate: number;
  /** Frozen weighted rate (%) a vendor funds — always 0 until P3-2. */
  vendorRate: number;
  /** The platform-funded slice of `amount` — all of it, in Phase 1. */
  platformAmount: number;
  /** The vendor-funded slice of `amount` — always 0 until P3-2. */
  vendorAmount: number;
  /** Immutable, currency-rounded amounts after the order cap, before refunds. */
  originalPlatformAmount?: number;
  originalVendorAmount?: number;
  /** The row's current, post-refund commission. */
  amount: number;
  /** What the ledger has actually been told so far; equals `amount` once settled. */
  postedAmount: number;
  approvalPostings: IAffiliateCommissionPosting[];
  status: AffiliateCommissionStatus;
  rejectedReason?: AffiliateCommissionRejectedReason;
  /** For display only — `approveDueCommissions` re-checks the real hold itself. */
  holdUntil?: Date | null;
  /** Queue position; separate from the hold estimate shown to the affiliate. */
  nextCheckAt?: Date | null;
  payoutId?: Types.ObjectId | null;
  /**
   * Whether this row's own consignment settled onto the PLATFORM's money
   * (a gateway, or COD the platform's own courier collected) rather than
   * the vendor's (cash the vendor took at their own door) — frozen at
   * creation from `lib/payments/payment-custody.ts`'s `isPlatformSettled`,
   * exactly as `book` is. House-store rows are always `true` (there is no
   * vendor to have collected the cash instead).
   *
   * P3-2's two claim fields below read this to pick the right collection
   * path for `vendorAmount`: a platform-settled row comes off the vendor's
   * next payout (`vendorFeePayoutId`); a vendor-settled one has nothing to
   * deduct from and is billed on a commission invoice instead
   * (`vendorFeeInvoiceId`) — the same split the regular commission already
   * draws between a payout's `commissionOffset` and `commissionOwedForVendor`.
   */
  platformSettled: boolean;
  /**
   * The vendor's own Payout (not `AffiliatePayout` — the affiliate's own) that
   * deducted this row's `vendorAmount` from what the vendor was sent (P3-2).
   * Set exactly once, by an atomic compare-and-set in `createPayout`; a row
   * with this set is no longer counted by `vendorAffiliateFeeOwed`.
   */
  vendorFeePayoutId?: Types.ObjectId | null;
  /**
   * The `CommissionInvoice` that billed this row's `vendorAmount` instead,
   * because the vendor — not the platform — held the cash on this sale
   * (`platformSettled: false`) and so has nothing a payout can deduct from.
   * Mutually exclusive with `vendorFeePayoutId` by construction: a row is
   * claimed by whichever one matches its own `platformSettled`.
   */
  vendorFeeInvoiceId?: Types.ObjectId | null;
  /**
   * When this row was last included in the weekly affiliate commission
   * digest (P4-2) — null until then. The digest claims rows with this unset,
   * so a row is summarized exactly once; a later adjustment to an
   * already-digested row is swept up by the next run, same as a fresh one.
   */
  digestedAt?: Date | null;
  events: IAffiliateCommissionEvent[];
  /** `orderId:subOrderId` — the idempotency key `createAffiliateCommissions` claims on. */
  key: string;
  createdAt: Date;
  updatedAt: Date;
}

const AffiliateCommissionSchema = new Schema<IAffiliateCommission>(
  {
    affiliateId: { type: Schema.Types.ObjectId, ref: "Affiliate", required: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    subOrderId: { type: Schema.Types.ObjectId, required: true },
    vendorId: { type: Schema.Types.ObjectId, ref: "Vendor", required: true },
    book: { type: String, enum: Object.values(LEDGER_BOOK), required: true },
    currency: { type: String, required: true, uppercase: true, trim: true },
    baseAmount: { type: Number, required: true, min: 0 },
    refundedBase: { type: Number, default: 0, min: 0 },
    platformRate: { type: Number, required: true, min: 0 },
    vendorRate: { type: Number, default: 0, min: 0 },
    platformAmount: { type: Number, default: 0 },
    vendorAmount: { type: Number, default: 0 },
    originalPlatformAmount: { type: Number, min: 0 },
    originalVendorAmount: { type: Number, min: 0 },
    amount: { type: Number, required: true },
    postedAmount: { type: Number, default: 0 },
    approvalPostings: { type: [AffiliateCommissionPostingSchema], default: [] },
    status: {
      type: String,
      enum: Object.values(AFFILIATE_COMMISSION_STATUS),
      default: AFFILIATE_COMMISSION_STATUS.PENDING,
    },
    rejectedReason: {
      type: String,
      enum: Object.values(AFFILIATE_COMMISSION_REJECTED_REASON),
    },
    holdUntil: { type: Date, default: null },
    nextCheckAt: { type: Date, default: null },
    payoutId: { type: Schema.Types.ObjectId, ref: "AffiliatePayout", default: null },
    // No default on `true`/`false` here on purpose, even though every new row
    // always sets it: a row written before P3-2 has neither this nor a
    // `vendorAmount` worth collecting, and `vendorAffiliateFeeOwed`'s own
    // `vendorAmount: { $gt: 0 }` guard is what actually keeps those rows out,
    // not this field.
    platformSettled: { type: Boolean },
    vendorFeePayoutId: { type: Schema.Types.ObjectId, ref: "Payout", default: null },
    vendorFeeInvoiceId: { type: Schema.Types.ObjectId, ref: "CommissionInvoice", default: null },
    digestedAt: { type: Date, default: null },
    events: { type: [AffiliateCommissionEventSchema], default: [] },
    key: { type: String, required: true, unique: true },
  },
  { timestamps: true },
);

// An affiliate's own commission list and dashboard numbers, newest first.
AffiliateCommissionSchema.index({ affiliateId: 1, status: 1, createdAt: -1 });
// `approveDueCommissions`'s own candidate page.
AffiliateCommissionSchema.index({ status: 1, holdUntil: 1 });
AffiliateCommissionSchema.index({ status: 1, nextCheckAt: 1, _id: 1 });
// `vendorAffiliateFeeOwed`'s own candidate page (P3-2): one vendor's
// approved, unclaimed, vendor-funded rows of one custody case, oldest first.
AffiliateCommissionSchema.index({
  vendorId: 1,
  book: 1,
  status: 1,
  platformSettled: 1,
  vendorFeePayoutId: 1,
  vendorFeeInvoiceId: 1,
  createdAt: 1,
});
// The weekly commission digest's candidate page (P4-2).
AffiliateCommissionSchema.index({ status: 1, digestedAt: 1 });

export const AffiliateCommission: Model<IAffiliateCommission> =
  mongoose.models.AffiliateCommission ||
  mongoose.model<IAffiliateCommission>("AffiliateCommission", AffiliateCommissionSchema);
