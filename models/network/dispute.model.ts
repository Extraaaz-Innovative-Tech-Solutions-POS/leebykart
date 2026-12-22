import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";

const { Schema, models, model } = mongoose;

export const DISPUTE_KINDS = ["weight", "cod_short", "damaged", "lost", "wrong_item", "other"] as const;
export const DISPUTE_STATUSES = ["open", "investigating", "resolved", "rejected"] as const;

/**
 * A logistics dispute (FR-25): a case on a network order with an owner, a
 * running note log, and an outcome. Any money it settles is posted through
 * the wallet adjustment path, never from here.
 */
const NetworkDisputeSchema = new Schema(
  {
    networkOrderId: { type: Schema.Types.ObjectId, ref: "NetworkOrder", required: true, index: true },
    orderNumber: { type: String },
    awb: { type: String },
    sellerVendorId: { type: String, index: true },
    supplierVendorIds: [{ type: String, index: true }],
    orgPath: [{ type: String, index: true }],
    kind: { type: String, enum: DISPUTE_KINDS, required: true },
    status: { type: String, enum: DISPUTE_STATUSES, default: "open", index: true },
    amountPaise: { type: Number, default: 0, min: 0 },
    openedBy: { type: String, required: true },
    owner: { type: String, default: null },
    notes: [
      new Schema(
        { at: { type: Date, default: Date.now }, by: String, text: { type: String, maxlength: 2000 } },
        { _id: false },
      ),
    ],
    outcome: { type: String, maxlength: 2000 },
    closedAt: { type: Date },
  },
  { timestamps: true },
);

export type NetworkDisputeRecord = InferSchemaType<typeof NetworkDisputeSchema> & {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const NetworkDispute = (models.NetworkDispute ||
  model("NetworkDispute", NetworkDisputeSchema)) as Model<NetworkDisputeRecord>;
