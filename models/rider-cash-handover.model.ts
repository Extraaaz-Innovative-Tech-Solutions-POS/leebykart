import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A cashier receiving cash from a rider (module spec §6). `jobIds` are the
 * delivery jobs this handover's cash is credited against (oldest first by
 * default — lib/delivery/cash-handover.ts), for the rider's own receipt.
 *
 * `amount` is the cash counted. With the netting switch on, the rider's pay
 * is taken out of what they still owe (module spec §6): `nettedPayout` is
 * that pay, worked out by the system, and `payoutId` the `RiderPayout` (method
 * `netted`) that records it. The cash held goes down by `amount` plus
 * `nettedPayout`; `shortage` is what the rider still holds afterwards.
 */
export interface IRiderCashHandover {
  _id: Types.ObjectId;
  riderId: Types.ObjectId;
  amount: number;
  currency: string;
  jobIds: Types.ObjectId[];
  receivedBy: Types.ObjectId;
  nettedPayout?: number;
  payoutId?: Types.ObjectId;
  /** What the rider held before this handover, and what they still hold after it. */
  heldBefore?: number;
  shortage?: number;
  /** The branch the cash was received at. */
  branchId?: Types.ObjectId;
  /** The open POS register session whose drawer the cash went into (module spec §6). */
  tillSessionId?: Types.ObjectId;
  note?: string;
  createdAt: Date;
}

const RiderCashHandoverSchema = new Schema<IRiderCashHandover>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true },
    jobIds: { type: [Schema.Types.ObjectId], ref: "DeliveryJob", default: [] },
    receivedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    nettedPayout: { type: Number, min: 0 },
    payoutId: { type: Schema.Types.ObjectId, ref: "RiderPayout" },
    heldBefore: { type: Number, min: 0 },
    shortage: { type: Number, min: 0 },
    branchId: { type: Schema.Types.ObjectId, ref: "InventoryLocation" },
    tillSessionId: { type: Schema.Types.ObjectId, ref: "PosRegisterSession" },
    note: { type: String, trim: true, maxlength: 1000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

RiderCashHandoverSchema.index({ riderId: 1, createdAt: -1 });

export const RiderCashHandover =
  models.RiderCashHandover ||
  model<IRiderCashHandover>("RiderCashHandover", RiderCashHandoverSchema);
