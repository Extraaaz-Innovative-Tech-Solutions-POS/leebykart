import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A top-up of a rider's wallet (delivery v2, PLAN §6.2 M2a): money put in so
 * the rider's balance (earnings minus cash held) climbs back above the store's
 * floor. Two ways to make one: the rider pays online through one of the
 * store's gateways (`method: "gateway"`, starts `pending`, becomes `paid` when
 * the gateway captures it — by webhook or by verifying the reference), or an
 * admin records money received another way (`recordedBy` set, born `paid`).
 *
 * The top-up is the payment attempt; the money it moves is the wallet entry
 * `top_up` (models/rider-wallet-entry.model.ts), which pays off cash held first
 * and credits the rest as earnings. `entryId` links the two once it is posted.
 * `key` is the idempotency key of the tap that started it: a retry returns the
 * same top-up instead of a second one.
 *
 * Statuses: `pending` (started, waiting for the gateway), `paid` (captured and
 * posted), `failed` (the gateway declined or the attempt expired), `refunded`
 * (paid, then given back: the entry is reversed by `top_up_reversed`).
 */
export const RIDER_TOP_UP_STATUS = {
  PENDING: "pending",
  PAID: "paid",
  FAILED: "failed",
  REFUNDED: "refunded",
} as const;
export type RiderTopUpStatus = (typeof RIDER_TOP_UP_STATUS)[keyof typeof RIDER_TOP_UP_STATUS];

/** How the money reached the store. */
export const RIDER_TOP_UP_METHOD = {
  /** The rider paid online through a payment gateway. */
  GATEWAY: "gateway",
  /** An admin recorded a bank transfer. */
  BANK_TRANSFER: "bank_transfer",
  /** An admin recorded cash received at an office or branch. */
  CASH: "cash",
  /** An admin recorded money received another way. */
  OTHER: "other",
} as const;
export type RiderTopUpMethod = (typeof RIDER_TOP_UP_METHOD)[keyof typeof RIDER_TOP_UP_METHOD];

export interface IRiderTopUp {
  _id: Types.ObjectId;
  riderId: Types.ObjectId;
  /** The whole sum put in, always positive, in `currency`. */
  amount: number;
  currency: string;
  status: RiderTopUpStatus;
  method: RiderTopUpMethod;
  /** The gateway's id (`stripe`, `sslcommerz`, …); for a gateway top-up only. */
  gateway?: string;
  /**
   * What the gateway's notification names the payment by, or the admin's own
   * reference (a bank reference). Ours (`rtu_<id>`, or the gateway's own
   * prefixed form) wherever we choose it; Stripe's session, PayPal's order and
   * Razorpay's payment link otherwise.
   */
  reference?: string;
  /**
   * The gateway's own id for the payment, where reading it back needs one
   * besides `reference`: PayMate's payment (named only in its webhook),
   * Pesapal's order tracking id, bKash's paymentID, MTN MoMo's X-Reference-Id,
   * ioTec's transaction.
   */
  paymentId?: string;
  /** Orange Money's pay token, without which its status cannot be read. */
  payToken?: string;
  /** Orange Money's notif token, which its notification must present. */
  notifToken?: string;
  /** One per tap that started it, kept for its retries. */
  key: string;
  /** Which finance book the earnings part belongs to. */
  book?: "own" | "marketplace";
  /** The wallet entry that posted it, once paid. */
  entryId?: Types.ObjectId;
  /** The reversing entry, once refunded. */
  reversalEntryId?: Types.ObjectId;
  /** How much of `amount` paid off cash held; the rest became earnings. */
  cashPortion?: number;
  /** The admin who recorded it, when it was not paid online. */
  recordedBy?: Types.ObjectId;
  note?: string;
  failureReason?: string;
  paidAt?: Date;
  failedAt?: Date;
  refundedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const RiderTopUpSchema = new Schema<IRiderTopUp>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, uppercase: true, trim: true },
    status: {
      type: String,
      enum: Object.values(RIDER_TOP_UP_STATUS),
      required: true,
      default: RIDER_TOP_UP_STATUS.PENDING,
    },
    method: { type: String, enum: Object.values(RIDER_TOP_UP_METHOD), required: true },
    gateway: { type: String, trim: true },
    reference: { type: String, trim: true, maxlength: 200 },
    paymentId: { type: String, trim: true, maxlength: 200 },
    payToken: { type: String, trim: true, maxlength: 500 },
    notifToken: { type: String, trim: true, maxlength: 500 },
    key: { type: String, required: true },
    book: { type: String, enum: ["own", "marketplace"] },
    entryId: { type: Schema.Types.ObjectId, ref: "RiderWalletEntry" },
    reversalEntryId: { type: Schema.Types.ObjectId, ref: "RiderWalletEntry" },
    cashPortion: { type: Number, min: 0 },
    recordedBy: { type: Schema.Types.ObjectId, ref: "User" },
    note: { type: String, trim: true, maxlength: 1000 },
    failureReason: { type: String, trim: true, maxlength: 500 },
    paidAt: { type: Date },
    failedAt: { type: Date },
    refundedAt: { type: Date },
  },
  { timestamps: true },
);

RiderTopUpSchema.index({ key: 1 }, { unique: true });
RiderTopUpSchema.index({ riderId: 1, createdAt: -1 });
RiderTopUpSchema.index({ status: 1, createdAt: -1 });
// A gateway's reference names one payment: the webhook and the verify call must find the same top-up.
RiderTopUpSchema.index(
  { gateway: 1, reference: 1 },
  { unique: true, partialFilterExpression: { gateway: { $type: "string" }, reference: { $type: "string" } } },
);

export const RiderTopUp = models.RiderTopUp || model<IRiderTopUp>("RiderTopUp", RiderTopUpSchema);
