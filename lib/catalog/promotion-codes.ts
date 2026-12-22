import mongoose, { Schema } from "mongoose";
import { Coupon } from "@/models/coupon.model";
import { TrackingCode } from "@/models/tracking-code.model";
import { financeTransaction, financeQuery } from "@/lib/finance/transaction";

// The unique _id serializes BOTH collections' writers, including generated
// referral/affiliate codes. The guard and actual create commit together.
const guardSchema = new Schema({ _id: String, version: Number }, { versionKey: false });
const CodeGuard = mongoose.models.PromotionCodeGuard || mongoose.model("PromotionCodeGuard", guardSchema);
function collision() { return Object.assign(new Error("This promotion code already exists"), { code: 11000, keyPattern: { code: 1 } }); }
async function lock(code: string) {
  await financeQuery(CodeGuard.updateOne({ _id: code }, { $inc: { version: 1 } }, { upsert: true }));
}
export async function createCouponWithCode(data: Record<string, unknown>) {
  const code = String(data.code || "").trim().toUpperCase();
  return financeTransaction("Create coupon code", async () => {
    await lock(code);
    const tracking = await financeQuery(TrackingCode.findOne({ code }).lean());
    if (tracking && !(data.source === "affiliate" && String(data.trackingCodeId) === String(tracking._id) &&
        String(data.affiliateId) === String(tracking.affiliateId))) throw collision();
    if (await Coupon.exists({ code })) throw collision();
    return new Coupon({ ...data, code }).save();
  });
}
export async function createTrackingCode(data: Record<string, unknown>) {
  const code = String(data.code || "").trim().toUpperCase();
  return financeTransaction("Create tracking code", async () => {
    await lock(code);
    if (await Coupon.exists({ code })) throw collision();
    return new TrackingCode({ ...data, code }).save();
  });
}
