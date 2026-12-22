import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * One line of a rider's wallet statement (module spec §8). Append-only, like
 * `LedgerEntry`: a correction is a new entry, never an edit. `key` is this
 * entry's own idempotency guard (same convention as `LedgerEntry.key`,
 * lib/finance/ledger.ts `postingKey`) — a retried delivery-confirm or
 * handover collides on it instead of crediting twice.
 *
 * Every type but `CASH_COLLECTED` and `CASH_HANDED_IN` posts to the finance
 * ledger too (Rider payable, lib/finance/postings.ts `riderDeliveryEarningsPostings`
 * and `riderWalletEntryPostings`). `CASH_COLLECTED`
 * and `CASH_HANDED_IN` do not: collecting and handing in cash the platform
 * already booked at delivery (`settleCodOnDelivery`) creates no new ledger
 * entries — see module spec §18 "Cash on delivery ... creates no new
 * entries." They only move the rider's own `cashHeld` balance.
 */
export const RIDER_WALLET_ENTRY_TYPE = {
  /** A job was delivered: the rider's calculated pay. Raises `earnings`. */
  DELIVERY_PAY: "delivery_pay",
  /** A failed attempt, when the plan pays for one. Raises `earnings`. */
  ATTEMPT_PAY: "attempt_pay",
  /** A parcel brought back to the branch, when the plan pays for the trip. Raises `earnings`. */
  RETURN_PAY: "return_pay",
  /** The online tip on a delivered parcel, in full. Raises `earnings`. */
  TIP: "tip",
  /** A target reached, or a bonus a manager added. Raises `earnings`. */
  BONUS: "bonus",
  /** The plan's monthly salary, posted on the 1st for the month before. Raises `earnings`. */
  SALARY: "salary",
  /** A manager's deduction, with a reason. Lowers `earnings`. */
  DEDUCTION: "deduction",
  /** A cash-on-delivery job was delivered. Raises `cashHeld`. */
  CASH_COLLECTED: "cash_collected",
  /** A cashier received cash from the rider. Lowers `cashHeld`. */
  CASH_HANDED_IN: "cash_handed_in",
  /** A manager wrote off cash the rider never handed in. Lowers `cashHeld`. */
  SHORTAGE_WRITTEN_OFF: "shortage_written_off",
  /** A payout was paid: lowers `earnings`, and `cashHeld` too when netted from cash. */
  PAYOUT: "payout",
  /** A paid payout did not arrive: its entry, put back. */
  PAYOUT_REVERSED: "payout_reversed",
  /**
   * Money the rider (or an admin for them) put in: it pays off `cashHeld` first
   * (lowers `cashHeld`) and the rest raises `earnings`. `amount` is the whole sum.
   */
  TOP_UP: "top_up",
  /** A top-up that was refunded or never settled: its entry, put back. */
  TOP_UP_REVERSED: "top_up_reversed",
  /** The plan's charge on a delivered job (`riderFee`). Lowers `earnings`. */
  COMMISSION: "commission",
  /** The shortfall a minimum guarantee made up for a window. Raises `earnings`. */
  GUARANTEE_TOP_UP: "guarantee_top_up",
} as const;

export type RiderWalletEntryType =
  (typeof RIDER_WALLET_ENTRY_TYPE)[keyof typeof RIDER_WALLET_ENTRY_TYPE];

export interface IRiderWalletEntry {
  _id: Types.ObjectId;
  riderId: Types.ObjectId;
  type: RiderWalletEntryType;
  /** Always positive; which balance it moves, and which way, is `type`. */
  amount: number;
  currency: string;
  earningsDelta: number;
  cashHeldDelta: number;
  /** Which finance book an earnings entry belongs to; a cash entry has none. */
  book?: "own" | "marketplace";
  jobId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  handoverId?: Types.ObjectId;
  payoutId?: Types.ObjectId;
  /** The `RiderTopUp` a `top_up` or its reversal belongs to. */
  topUpId?: Types.ObjectId;
  /** The pay plan and version a delivery's pay was worked out under, with its parts. */
  plan?: { id?: string; version?: string; breakdown?: { fixed: number; commission: number; distance: number } };
  note?: string;
  recordedBy?: Types.ObjectId;
  key: string;
  createdAt: Date;
}

const RiderWalletEntrySchema = new Schema<IRiderWalletEntry>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: Object.values(RIDER_WALLET_ENTRY_TYPE), required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true },
    earningsDelta: { type: Number, required: true, default: 0 },
    cashHeldDelta: { type: Number, required: true, default: 0 },
    book: { type: String, enum: ["own", "marketplace"] },
    jobId: { type: Schema.Types.ObjectId, ref: "DeliveryJob" },
    orderId: { type: Schema.Types.ObjectId, ref: "Order" },
    handoverId: { type: Schema.Types.ObjectId, ref: "RiderCashHandover" },
    payoutId: { type: Schema.Types.ObjectId, ref: "RiderPayout" },
    topUpId: { type: Schema.Types.ObjectId, ref: "RiderTopUp" },
    plan: {
      id: { type: String },
      version: { type: String },
      breakdown: {
        fixed: { type: Number },
        commission: { type: Number },
        distance: { type: Number },
      },
    },
    note: { type: String, trim: true, maxlength: 1000 },
    recordedBy: { type: Schema.Types.ObjectId, ref: "User" },
    key: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

RiderWalletEntrySchema.index({ key: 1 }, { unique: true });
RiderWalletEntrySchema.index({ riderId: 1, createdAt: -1 });
RiderWalletEntrySchema.index({ riderId: 1, type: 1, createdAt: -1 });

export const RiderWalletEntry =
  models.RiderWalletEntry || model<IRiderWalletEntry>("RiderWalletEntry", RiderWalletEntrySchema);
