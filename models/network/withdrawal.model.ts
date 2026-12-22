import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";

const { Schema, models, model } = mongoose;

/** A request to pay a wallet balance to the KYC bank account (FR-30). */
const NetworkWithdrawalSchema = new Schema(
  {
    party: {
      kind: { type: String, enum: ["supplier", "franchise", "distributor", "seller"], required: true },
      id: { type: String, required: true },
    },
    partyName: { type: String },
    orgPath: [{ type: String, index: true }],
    sellerVendorId: { type: String },
    supplierVendorIds: [{ type: String }],
    amountPaise: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ["requested", "approved", "paid", "rejected"], default: "requested", index: true },
    /** The KYC account at request time; payment must go here. */
    bank: {
      accountName: { type: String },
      ifsc: { type: String },
      accountLast4: { type: String },
    },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedAt: { type: Date },
    paidAt: { type: Date },
    utr: { type: String, trim: true },
    note: { type: String, trim: true },
  },
  { timestamps: true },
);

NetworkWithdrawalSchema.index({ "party.kind": 1, "party.id": 1, createdAt: -1 });

export type NetworkWithdrawalRecord = InferSchemaType<typeof NetworkWithdrawalSchema> & { _id: mongoose.Types.ObjectId };

export const NetworkWithdrawal = (models.NetworkWithdrawal ||
  model("NetworkWithdrawal", NetworkWithdrawalSchema)) as Model<NetworkWithdrawalRecord>;

/** Gap-free invoice and statement series per financial year (FR-32). */
const NetworkCounterSchema = new Schema({ _id: { type: String }, seq: { type: Number, default: 0 } });

export const NetworkCounter = (models.NetworkCounter ||
  model("NetworkCounter", NetworkCounterSchema)) as Model<{ _id: string; seq: number }>;

export async function nextSequence(name: string): Promise<number> {
  const doc = await NetworkCounter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, new: true }).lean();
  return doc!.seq;
}
