import mongoose, { Schema } from "mongoose";

/** One durable payment/refund reconciliation per order, independent of loyalty. */
const schema = new Schema({
  _id: { type: Schema.Types.ObjectId, ref: "Order" },
  revision: { type: String, required: true },
  dueAt: { type: Date, required: true },
  attempts: { type: Number, default: 0 },
  lastError: { type: String },
}, { timestamps: true });
schema.index({ dueAt: 1 });

export const ReferralRewardJob = mongoose.models.ReferralRewardJob || mongoose.model("ReferralRewardJob", schema);
