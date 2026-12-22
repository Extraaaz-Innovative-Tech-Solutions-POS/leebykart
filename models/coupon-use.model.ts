import mongoose, { Schema } from "mongoose";
import { financeSessionPlugin } from "@/lib/finance/session-plugin";

/** A payment's right to one coupon use. Bound payments never expire by clock. */
const schema = new Schema({
  couponId: { type: Schema.Types.ObjectId, required: true, ref: "Coupon" },
  activeKey: { type: String },
  shopperKeys: { type: [String], required: true },
  state: { type: String, enum: ["held", "used", "released"], required: true },
  bound: { type: Boolean, default: false },
  expiresAt: { type: Date, required: true },
  orderId: { type: Schema.Types.ObjectId, ref: "Order" },
}, { timestamps: true });
schema.index({ activeKey: 1 }, { unique: true, partialFilterExpression: { activeKey: { $gt: "" } } });
schema.index({ couponId: 1, state: 1, shopperKeys: 1 });
schema.index({ orderId: 1 }, { unique: true, partialFilterExpression: { state: "used", orderId: { $exists: true } } });
schema.index({ state: 1, bound: 1, expiresAt: 1 });
schema.plugin(financeSessionPlugin);
export const CouponUse = mongoose.models.CouponUse || mongoose.model("CouponUse", schema);
