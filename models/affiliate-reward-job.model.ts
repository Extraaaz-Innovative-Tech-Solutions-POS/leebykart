import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/** One recoverable commission creation/refund sync per attributed order. */
const schema = new Schema({
  _id: { type: Schema.Types.ObjectId, ref: "Order" },
  revision: { type: String, required: true },
  dueAt: { type: Date, required: true },
  attempts: { type: Number, default: 0 },
  lastError: { type: String },
}, { timestamps: true });
schema.index({ dueAt: 1 });

export const AffiliateRewardJob = models.AffiliateRewardJob || model("AffiliateRewardJob", schema);
