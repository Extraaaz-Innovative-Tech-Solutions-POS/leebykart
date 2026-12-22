import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A payout moves a rider's earnings to the rider (module spec §9). Three ways
 * to start one: the store pays ("Pay rider"), the rider asks from the app, or
 * the schedule drafts one. A handover that nets the rider's pay out of their
 * cash makes one too, already paid, by the method `netted`.
 *
 * Statuses: `requested` (the rider asked; waiting for a manager), `pending`
 * (approved or drafted; waiting to be paid), `paid` (money sent; earnings
 * reduced), `failed` (a paid payout did not arrive; the amount is back in the
 * wallet), `cancelled` (withdrawn before payment).
 *
 * The store sends the money itself and records the method and reference; this
 * release pushes nothing to banks or wallets (module spec §9, §21).
 */
export const RIDER_PAYOUT_STATUS = {
  REQUESTED: "requested",
  PENDING: "pending",
  PAID: "paid",
  FAILED: "failed",
  CANCELLED: "cancelled",
} as const;
export type RiderPayoutStatus = (typeof RIDER_PAYOUT_STATUS)[keyof typeof RIDER_PAYOUT_STATUS];

/** A payout that still waits: it has not reduced the rider's earnings yet. */
export const OPEN_RIDER_PAYOUT_STATUSES: RiderPayoutStatus[] = [
  RIDER_PAYOUT_STATUS.REQUESTED,
  RIDER_PAYOUT_STATUS.PENDING,
];

export const RIDER_PAYOUT_METHOD = {
  CASH: "cash",
  BANK_TRANSFER: "bank_transfer",
  MOBILE_WALLET: "mobile_wallet",
  /** Taken out of the cash the rider handed in. */
  NETTED: "netted",
} as const;
export type RiderPayoutMethod = (typeof RIDER_PAYOUT_METHOD)[keyof typeof RIDER_PAYOUT_METHOD];

export const RIDER_PAYOUT_SOURCE = {
  STORE: "store",
  RIDER_REQUEST: "rider_request",
  SCHEDULE: "schedule",
  HANDOVER: "handover",
} as const;
export type RiderPayoutSource = (typeof RIDER_PAYOUT_SOURCE)[keyof typeof RIDER_PAYOUT_SOURCE];

export interface IRiderPayoutEvent {
  at: Date;
  status: RiderPayoutStatus;
  by?: Types.ObjectId;
  note?: string;
}

export interface IRiderPayout {
  _id: Types.ObjectId;
  /** `RP-000123`. */
  number: string;
  riderId: Types.ObjectId;
  amount: number;
  currency: string;
  source: RiderPayoutSource;
  status: RiderPayoutStatus;
  method?: RiderPayoutMethod;
  /** The transaction id, receipt number or note the store keeps for the money it sent. */
  reference?: string;
  /** What the rider wrote on a request, or the manager on a payout. */
  note?: string;
  /** How the amount was taken from the finance books, fixed when it is paid. */
  bookSplit?: { own: number; marketplace: number };
  /** A scheduled draft's period (`weekly:2026-10-19`): one draft per rider per period. */
  scheduleKey?: string;
  /** The handover a netted payout came from. */
  handoverId?: Types.ObjectId;
  requestedAt?: Date;
  approvedAt?: Date;
  approvedBy?: Types.ObjectId;
  paidAt?: Date;
  paidBy?: Types.ObjectId;
  failedAt?: Date;
  failureReason?: string;
  cancelledAt?: Date;
  cancelledBy?: Types.ObjectId;
  history: IRiderPayoutEvent[];
  createdAt: Date;
  updatedAt: Date;
}

const RiderPayoutSchema = new Schema<IRiderPayout>(
  {
    number: { type: String, required: true, unique: true },
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, uppercase: true },
    source: { type: String, enum: Object.values(RIDER_PAYOUT_SOURCE), required: true },
    status: { type: String, enum: Object.values(RIDER_PAYOUT_STATUS), required: true },
    method: { type: String, enum: Object.values(RIDER_PAYOUT_METHOD) },
    reference: { type: String, trim: true, maxlength: 200 },
    note: { type: String, trim: true, maxlength: 1000 },
    bookSplit: {
      own: { type: Number, min: 0 },
      marketplace: { type: Number, min: 0 },
    },
    scheduleKey: { type: String },
    handoverId: { type: Schema.Types.ObjectId, ref: "RiderCashHandover" },
    requestedAt: { type: Date },
    approvedAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    paidAt: { type: Date },
    paidBy: { type: Schema.Types.ObjectId, ref: "User" },
    failedAt: { type: Date },
    failureReason: { type: String, trim: true, maxlength: 1000 },
    cancelledAt: { type: Date },
    cancelledBy: { type: Schema.Types.ObjectId, ref: "User" },
    history: {
      type: [
        new Schema<IRiderPayoutEvent>(
          {
            at: { type: Date, required: true, default: Date.now },
            status: { type: String, enum: Object.values(RIDER_PAYOUT_STATUS), required: true },
            by: { type: Schema.Types.ObjectId, ref: "User" },
            note: { type: String, trim: true, maxlength: 1000 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

RiderPayoutSchema.index({ riderId: 1, createdAt: -1 });
RiderPayoutSchema.index({ status: 1, createdAt: -1 });
// One open request at a time per rider (module spec §9): the second is refused by the database.
RiderPayoutSchema.index(
  { riderId: 1 },
  { unique: true, partialFilterExpression: { status: RIDER_PAYOUT_STATUS.REQUESTED }, name: "one_open_request" },
);
// One scheduled draft per rider per period: the pay run can be run twice.
RiderPayoutSchema.index(
  { riderId: 1, scheduleKey: 1 },
  { unique: true, partialFilterExpression: { scheduleKey: { $exists: true } }, name: "one_draft_per_period" },
);

export const RiderPayout = models.RiderPayout || model<IRiderPayout>("RiderPayout", RiderPayoutSchema);
