import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/** A per-code/visitor lock; neither raw visitor IDs nor IP addresses live here. */
const schema = new Schema({
  _id: { type: String },
  version: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AffiliateClickClaim = models.AffiliateClickClaim || model("AffiliateClickClaim", schema);
