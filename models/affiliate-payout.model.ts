/**
 * AffiliatePayout — one row per cash-out of an affiliate's commission balance.
 *
 * Deliberately a separate model from the vendor `Payout` (models/payout.model.ts):
 * that model is vendor-only (preorder reserves, commission invoices, overpayment
 * recovery — none of which an affiliate has), and bolting an unrelated payee
 * kind onto it would make every vendor-only field optional for no reason. The
 * state machine and the recording flow it borrows from vendor payouts
 * (`runFinanceOperation`, `expectedVersion`, `requestKey`, `settlementPostings`)
 * are copied exactly — see lib/affiliate/payouts.ts.
 */

import { mongoose } from "@/lib/db";
import { AFFILIATE_PAYOUT_METHODS } from "@/lib/affiliate/settings";
import { LEDGER_BOOK } from "@/lib/finance/accounts";

const { Schema, models, model } = mongoose;

export const AFFILIATE_PAYOUT_STATUSES = [
  "draft",
  "processing",
  "paid",
  "failed",
  "cancelled",
  "returned",
] as const;
export type AffiliatePayoutStatus = (typeof AFFILIATE_PAYOUT_STATUSES)[number];

/** How the store's own money actually left — same three rails a vendor payout records. */
export const AFFILIATE_PAYOUT_PAID_FROM = ["bank", "cash", "gateway"] as const;
export type AffiliatePayoutPaidFrom = (typeof AFFILIATE_PAYOUT_PAID_FROM)[number];

const AffiliatePayoutByBookSchema = new Schema(
  {
    book: { type: String, enum: Object.values(LEDGER_BOOK), required: true },
    amount: { type: Number, required: true },
  },
  { _id: false },
);

const AffiliatePayoutStatusHistorySchema = new Schema(
  {
    status: { type: String, required: true },
    at: { type: Date, required: true },
    by: { type: String },
    note: { type: String, trim: true, maxlength: 2000 },
  },
  { _id: false },
);

export interface IAffiliatePayoutByBook {
  book: (typeof LEDGER_BOOK)[keyof typeof LEDGER_BOOK];
  /** Can be negative — a book whose refunds outran its own earnings is shown as such. */
  amount: number;
}

/**
 * What the money was sent to, frozen at draft time from the affiliate's
 * CONFIRMED payout details (lib/affiliate/payout-details.ts) — a later change
 * to those details never rewrites a payout already drawn up.
 */
export interface IAffiliatePayoutPayeeSnapshot {
  method: (typeof AFFILIATE_PAYOUT_METHODS)[number];
  /** Shape depends on `method` — see Affiliate.payout.details. Absent for store_credit. */
  details?: unknown;
}

export interface IAffiliatePayout extends mongoose.Document {
  affiliateId: mongoose.Types.ObjectId;
  currency: string;
  periodStart?: Date;
  periodEnd: Date;
  commissionIds: mongoose.Types.ObjectId[];
  /** Frozen source amounts; payment refuses a draft whose commission changed. */
  commissionSnapshot?: Array<{ commissionId: mongoose.Types.ObjectId; book: string; amount: number }>;
  /** The sum of the newly-included commissions, before any negative carry ate into it. */
  gross: number;
  /** How much of `gross` a prior period's negative balance absorbed — see affiliateBalance. */
  negativeRecovered: number;
  /** What is actually sent: gross − negativeRecovered, never negative. */
  amount: number;
  byBook: IAffiliatePayoutByBook[];
  method: (typeof AFFILIATE_PAYOUT_METHODS)[number];
  /** Extra store credit on top of `amount`, only when `method` is store_credit. */
  bonusAmount: number;
  payeeSnapshot: IAffiliatePayoutPayeeSnapshot;
  status: AffiliatePayoutStatus;
  paidAt?: Date;
  paidFrom?: AffiliatePayoutPaidFrom;
  reference?: string;
  note?: string;
  reversedAt?: Date;
  reversedBy?: string;
  createdBy?: string;
  paidBy?: string;
  /** The exact ledger legs this payout posted when paid — replayed verbatim on return. */
  settlementPostings?: unknown[];
  /** The store-credit lot this payout issued, when `method` is store_credit. */
  storeCreditTransactionId?: mongoose.Types.ObjectId;
  version: number;
  /** Monthly key; a replacement after cancellation/failure/return appends the previous payout id. */
  key: string;
  statusHistory: Array<{ status: string; at: Date; by?: string; note?: string }>;
  createdAt: Date;
  updatedAt: Date;
}

const AffiliatePayoutSchema = new Schema<IAffiliatePayout>(
  {
    affiliateId: { type: Schema.Types.ObjectId, ref: "Affiliate", required: true, index: true },
    currency: { type: String, required: true, uppercase: true, trim: true },
    periodStart: { type: Date },
    periodEnd: { type: Date, required: true },
    commissionIds: { type: [Schema.Types.ObjectId], default: [] },
    commissionSnapshot: { type: [new Schema({
      commissionId: { type: Schema.Types.ObjectId, required: true },
      book: { type: String, enum: Object.values(LEDGER_BOOK), required: true },
      amount: { type: Number, required: true },
    }, { _id: false })], default: undefined },
    gross: { type: Number, required: true, default: 0 },
    negativeRecovered: { type: Number, required: true, default: 0, min: 0 },
    amount: { type: Number, required: true, default: 0, min: 0 },
    byBook: { type: [AffiliatePayoutByBookSchema], default: [] },
    method: { type: String, enum: AFFILIATE_PAYOUT_METHODS, required: true },
    bonusAmount: { type: Number, default: 0, min: 0 },
    payeeSnapshot: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: AFFILIATE_PAYOUT_STATUSES,
      default: "draft",
      index: true,
    },
    paidAt: { type: Date },
    paidFrom: { type: String, enum: AFFILIATE_PAYOUT_PAID_FROM },
    reference: { type: String, trim: true, maxlength: 120 },
    note: { type: String, trim: true, maxlength: 2000 },
    reversedAt: { type: Date },
    reversedBy: { type: String, trim: true },
    createdBy: { type: String, trim: true },
    paidBy: { type: String, trim: true },
    settlementPostings: { type: [Schema.Types.Mixed], default: undefined },
    storeCreditTransactionId: { type: Schema.Types.ObjectId },
    version: { type: Number, default: 0, min: 0 },
    key: { type: String, required: true, unique: true },
    statusHistory: { type: [AffiliatePayoutStatusHistorySchema], default: [] },
  },
  { timestamps: true },
);

AffiliatePayoutSchema.index({ affiliateId: 1, status: 1, createdAt: -1 });
AffiliatePayoutSchema.index({ status: 1, createdAt: -1 });

export const AffiliatePayout =
  (models.AffiliatePayout as mongoose.Model<IAffiliatePayout> | undefined) ||
  model<IAffiliatePayout>("AffiliatePayout", AffiliatePayoutSchema);
