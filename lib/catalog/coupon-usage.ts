import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { Coupon, Order } from "@/models";
import { CouponUse } from "@/models/coupon-use.model";
import { ValidationError } from "@/lib/api/errors";
import { financeTransaction } from "@/lib/finance/transaction";
import { couponRuleErrors } from "@/lib/catalog/coupon-rules";

const WINDOW_MS = 30 * 60 * 1000;
export class CouponUseUnavailableError extends ValidationError {
  constructor(message = "This coupon has reached its usage limit") {
    super({ code: [message] });
    this.name = "CouponUseUnavailableError";
  }
}
export function couponHoldKey(customerId: string, checkout?: string) {
  return `c_${String(customerId).replace(/[^A-Za-z0-9_-]/g, "_")}${checkout ? `_${createHash("sha256").update(checkout).digest("hex")}` : ""}`;
}
type Shopper = { userId?: string; email?: string };
const normalizedEmail = (email?: string) => email?.trim().toLowerCase();
function shopperKeys(shopper: Shopper, fallback?: string) {
  return [
    ...(shopper.userId ? [`u_${shopper.userId}`] : []),
    ...(normalizedEmail(shopper.email) ? [`e_${createHash("sha256").update(normalizedEmail(shopper.email)!).digest("hex")}`] : []),
    ...(!shopper.userId && !shopper.email && fallback ? [fallback] : []),
  ];
}
const heldFilter = (couponId: unknown) => ({
  couponId, state: "held",
  $or: [{ bound: true }, { expiresAt: { $gt: new Date() } }],
});
async function lockCoupon(couponId: string) {
  // Every reservation and consumption writes this document. Transactions that
  // raced on the same coupon retry before reading the customer/order counts.
  const coupon = await Coupon.findOneAndUpdate(
    { _id: couponId }, { $inc: { reservationVersion: 1 }, $max: { usedCount: 0 } },
    { returnDocument: "after", timestamps: false },
  ).select("+holds").lean();
  if (!coupon) throw new CouponUseUnavailableError("This coupon is no longer available");
  return coupon;
}
async function assertRoom(coupon: Awaited<ReturnType<typeof lockCoupon>>, shopper: Shopper, own?: string) {
  const live = heldFilter(coupon._id);
  const held = await CouponUse.countDocuments({ ...live, ...(own ? { _id: { $ne: own } } : {}) });
  const legacy = Object.values((coupon.holds || {}) as Record<string, Date>).filter(date => new Date(date) > new Date()).length;
  if (coupon.usageLimit && coupon.usedCount + held + legacy >= coupon.usageLimit) throw new CouponUseUnavailableError();
  const identity = [
    ...(shopper.userId ? [{ customerId: shopper.userId }] : []),
    ...(normalizedEmail(shopper.email) ? [{ guestEmail: normalizedEmail(shopper.email) }] : []),
  ];
  if (!identity.length) return;
  const standing = {
    $or: identity, status: { $ne: "cancelled" }, paymentStatus: { $ne: "refunded" },
  };
  if (coupon.firstOrderOnly && await Order.exists({ ...standing, paymentStatus: { $in: ["paid", "partially_paid", "partially_refunded", "refunded"] } })) {
    throw new CouponUseUnavailableError("This code is for new customers only");
  }
  if (!coupon.perUserLimit) return;
  const used = await Order.countDocuments({
    ...standing,
    $and: [{ $or: [{ "coupon.couponId": coupon._id }, { "coupon.couponId": { $exists: false }, "coupon.code": coupon.code }] }],
    "coupon.usageIncremented": true,
  });
  const pending = await CouponUse.countDocuments({
    couponId: coupon._id, shopperKeys: { $in: shopperKeys(shopper) },
    ...(own ? { _id: { $ne: own } } : {}),
    $or: [
      { state: "held", $or: [{ bound: true }, { expiresAt: { $gt: new Date() } }] },
      { state: "used", orderId: { $exists: false } },
    ],
  });
  if (used + pending >= coupon.perUserLimit) {
    throw new CouponUseUnavailableError("You have already used this coupon, or it is reserved for another checkout");
  }
}

/** Only unbound preparations expire. A provider-backed payment keeps its use. */
export async function holdCouponUse(params: { couponId: string; holdKey: string } & Shopper): Promise<string> {
  return financeTransaction("Reserve coupon use", async () => {
    const coupon = await lockCoupon(params.couponId);
    if (Object.keys(couponRuleErrors(coupon)).length) throw new CouponUseUnavailableError("This coupon's rules need review before it can be used");
    const activeKey = `${params.couponId}:${params.holdKey}`;
    const existing = await CouponUse.findOne({ activeKey });
    if (existing && (existing.bound || existing.expiresAt > new Date())) {
      const keys = shopperKeys(params);
      if (keys.length && !existing.shopperKeys.some((key: string) => keys.includes(key))) throw new CouponUseUnavailableError("This coupon is reserved for a different checkout customer");
      return String(existing._id);
    }
    if (existing) await CouponUse.updateOne({ _id: existing._id }, { $set: { state: "released" }, $unset: { activeKey: "" } });
    if (coupon.status !== "active" || coupon.startDate > new Date() || (coupon.endDate && coupon.endDate < new Date())) {
      throw new CouponUseUnavailableError("This coupon is no longer available");
    }
    const shopper = { userId: params.userId || params.holdKey.match(/^c_([a-f\d]{24})$/i)?.[1], email: params.email };
    await assertRoom(coupon, shopper);
    const use = new CouponUse({ couponId: coupon._id, activeKey, shopperKeys: shopperKeys(shopper, params.holdKey), state: "held", expiresAt: new Date(Date.now() + WINDOW_MS) });
    await use.save();
    return String(use._id);
  });
}

export async function bindCouponUse(reservationId?: string) {
  if (!reservationId) return;
  await financeTransaction("Bind coupon payment", async () => {
    const use = await CouponUse.findById(reservationId);
    if (!use) throw new CouponUseUnavailableError();
    await lockCoupon(String(use.couponId));
    if (use.state === "released" || (!use.bound && use.expiresAt <= new Date())) {
      throw new CouponUseUnavailableError("This coupon reservation expired. Apply the code again");
    }
    await CouponUse.updateOne({ _id: reservationId }, { $set: { bound: true } });
  });
}

/** A superseded checkout may hand its slot to the next try of the same cart. */
export async function unbindCouponUse(reservationId?: string) {
  if (!reservationId) return;
  await financeTransaction("Hand off coupon reservation", async () => {
    const use = await CouponUse.findById(reservationId);
    if (!use || use.state !== "held") return;
    await lockCoupon(String(use.couponId));
    if (!use.bound && use.expiresAt <= new Date()) return;
    await CouponUse.updateOne({ _id: reservationId }, { $set: { bound: false, expiresAt: new Date(Date.now() + WINDOW_MS) } });
  });
}
export async function unbindOrderCoupon(orderId: string) {
  const order = await Order.findById(orderId).select("coupon");
  await unbindCouponUse(order?.coupon?.reservationId);
}

/** A COD/pay-later commitment is counted before its order is created. */
export async function takeCouponUse(params: { couponId: string; holdKey: string; reservationId?: string } & Shopper) {
  const id = params.reservationId || await holdCouponUse(params);
  await financeTransaction("Commit coupon use", async () => {
    const coupon = await lockCoupon(params.couponId);
    const use = await CouponUse.findOne({ _id: id, couponId: params.couponId });
    if (!use || use.state === "released" || (!use.bound && use.expiresAt <= new Date())) throw new CouponUseUnavailableError();
    if (use.state === "used") return;
    if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) throw new CouponUseUnavailableError();
    await Coupon.updateOne({ _id: params.couponId }, { $inc: { usedCount: 1 } });
    await CouponUse.updateOne({ _id: id }, { $set: { state: "used", bound: true } });
  });
  return id;
}

async function releaseUse(id: string) {
  const use = await CouponUse.findById(id);
  if (!use || use.state === "released") return;
  if (await Coupon.exists({ _id: use.couponId })) {
    await lockCoupon(String(use.couponId));
    if (use.state === "used") await Coupon.updateOne({ _id: use.couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
  }
  await CouponUse.updateOne({ _id: id }, { $set: { state: "released" }, $unset: { activeKey: "" } });
}
export async function releaseCouponReservation(reservationId?: string, heldOnly = false) {
  if (reservationId) await financeTransaction("Release coupon reservation", async () => {
    if (heldOnly && !(await CouponUse.exists({ _id: reservationId, state: "held" }))) return;
    await releaseUse(reservationId);
  });
}
export async function releaseCouponUse(couponId?: string, reservationId?: string) {
  if (reservationId) return financeTransaction("Release unplaced coupon use", async () => {
    // A failed checkout can lose to another payment for the same cart. Its
    // rollback must not give back a receipt already attached to that order.
    const use = await CouponUse.findById(reservationId);
    if (!use || use.orderId) return;
    await releaseUse(reservationId);
  });
  if (!couponId || !Types.ObjectId.isValid(couponId)) return;
  await financeTransaction("Release legacy coupon use", async () => {
    await lockCoupon(couponId);
    await Coupon.updateOne({ _id: couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
  });
}

/** Counter, durable receipt and order flag either all commit or all roll back. */
export async function applyCouponUsageForOrder(orderId: string) {
  if (!Types.ObjectId.isValid(orderId)) return false;
  if (!(await Order.exists({ _id: orderId, "coupon.couponId": { $exists: true, $ne: null } }))) return false;
  return financeTransaction("Apply order coupon use", async () => {
    const order = await Order.findById(orderId);
    if (!order?.coupon?.couponId) return false;
    const coupon = await lockCoupon(String(order.coupon.couponId));
    const id = order.coupon.reservationId;
    if (id) {
      const use = await CouponUse.findOne({ _id: id, couponId: coupon._id });
      if (!use || use.state === "released" || (use.orderId && String(use.orderId) !== orderId) || (!use.bound && use.expiresAt <= new Date())) throw new CouponUseUnavailableError();
      if (use.state === "held") {
        if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) throw new CouponUseUnavailableError();
        if (coupon.firstOrderOnly && await Order.exists({ _id: { $ne: orderId }, status: { $ne: "cancelled" },
          paymentStatus: { $in: ["paid", "partially_paid", "partially_refunded", "refunded"] },
          $or: [{ customerId: order.customerId }, ...(order.guestEmail ? [{ guestEmail: order.guestEmail }] : [])] })) {
          throw new CouponUseUnavailableError("This code is for new customers only");
        }
        // Legacy migrations can find more pending promises than the old
        // engine's limits allowed. Only the permitted payments may commit.
        if (coupon.perUserLimit) {
          const count = await Order.countDocuments({ _id: { $ne: orderId }, "coupon.couponId": coupon._id,
            "coupon.usageIncremented": true, status: { $ne: "cancelled" }, paymentStatus: { $ne: "refunded" },
            $or: [{ customerId: order.customerId }, ...(order.guestEmail ? [{ guestEmail: order.guestEmail }] : [])] });
          if (count >= coupon.perUserLimit) throw new CouponUseUnavailableError("You have already used this coupon");
        }
        await Coupon.updateOne({ _id: coupon._id }, { $inc: { usedCount: 1 } });
      }
      await CouponUse.updateOne({ _id: id }, { $set: { state: "used", bound: true, orderId }, $unset: { activeKey: "" } });
    } else {
      if (order.coupon.usageIncremented) return false;
      // An order written before reservations existed must acquire a use now.
      // Its own old hold is removed; another payment's hold is never borrowed.
      const own = couponHoldKey(String(order.customerId));
      if (coupon.holds) delete (coupon.holds as unknown as Record<string, Date>)[own];
      await assertRoom(coupon, { userId: String(order.customerId), email: order.guestEmail });
      await Coupon.updateOne({ _id: coupon._id }, { $inc: { usedCount: 1 }, $unset: { [`holds.${own}`]: "" } });
    }
    const changed = !order.coupon.usageIncremented;
    await Order.updateOne({ _id: orderId }, { $set: { "coupon.usageIncremented": true } });
    return changed;
  });
}

export async function reverseCouponUsageForOrder(orderId: string) {
  if (!Types.ObjectId.isValid(orderId)) return;
  if (!(await Order.exists({ _id: orderId, "coupon.couponId": { $exists: true, $ne: null } }))) return;
  await financeTransaction("Reverse order coupon use", async () => {
    const order = await Order.findById(orderId);
    if (!order?.coupon?.couponId) return;
    if (order.coupon.reservationId) await releaseUse(order.coupon.reservationId);
    else if (order.coupon.usageIncremented && await Coupon.exists({ _id: order.coupon.couponId })) {
      await lockCoupon(String(order.coupon.couponId));
      await Coupon.updateOne({ _id: order.coupon.couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
    }
    await Order.updateOne({ _id: orderId }, { $set: { "coupon.usageIncremented": false } });
  });
}

/** Pay links re-acquire a released/expired preparation before taking money. */
export async function reserveOrderCoupon(orderId: string) {
  const order = await Order.findById(orderId);
  if (!order?.coupon?.couponId || order.coupon.usageIncremented) return;
  const current = order.coupon.reservationId && await CouponUse.findById(order.coupon.reservationId);
  if (current && current.state !== "released" && (current.bound || current.expiresAt > new Date())) return;
  const reservationId = await holdCouponUse({ couponId: String(order.coupon.couponId), holdKey: `pay_${orderId}`,
    userId: order.guestEmail ? undefined : String(order.customerId), email: order.guestEmail });
  await Order.updateOne({ _id: orderId, "coupon.usageIncremented": { $ne: true } }, { $set: { "coupon.reservationId": reservationId } });
}
export async function bindOrderCoupon(orderId: string) {
  const order = await Order.findById(orderId).select("coupon");
  if (!order?.coupon?.usageIncremented) await bindCouponUse(order?.coupon?.reservationId);
}

export async function assertCouponMayBeDeleted(couponId: string) {
  if (await CouponUse.exists({ couponId, $or: [
    { state: "held", $or: [{ bound: true }, { expiresAt: { $gt: new Date() } }] },
    { state: "used", orderId: { $exists: false } },
  ] })) throw new ValidationError("This coupon has checkouts taking payment. Disable it, or wait for those payments to finish before deleting it");
}
