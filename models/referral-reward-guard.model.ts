import mongoose, { Schema, type Types } from "mongoose";

/** Durable cap reservations survive a crash between credit issuance and final status. */
interface ReferralRewardGuard {
  _id: Types.ObjectId;
  reservations: Array<{ referralId: string; at: Date }>;
}

const schema = new Schema<ReferralRewardGuard>({
  _id: { type: Schema.Types.ObjectId, required: true },
  reservations: { type: [{ _id: false, referralId: String, at: Date }], default: [] },
});

export const ReferralRewardGuard = mongoose.models.ReferralRewardGuard ||
  mongoose.model<ReferralRewardGuard>("ReferralRewardGuard", schema);

const orderSchema = new Schema({
  _id: { type: Schema.Types.ObjectId, required: true },
  referralId: { type: Schema.Types.ObjectId, required: true },
});
export const ReferralOrderGuard = mongoose.models.ReferralOrderGuard ||
  mongoose.model("ReferralOrderGuard", orderSchema);
