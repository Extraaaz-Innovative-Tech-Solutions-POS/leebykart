import "server-only";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { successResponse } from "@/lib/api/response";
import { Coupon } from "@/models";
import { COUPON_SOURCE, CouponStatus } from "@/models/coupon.model";

/**
 * GET /api/referral/friend-coupon — the signed-in shopper's own, still-usable
 * referral discount, if any. Checkout reads this once, on mount, to apply it
 * for them when the cart holds no coupon of its own (the spec: "cart-এ অন্য
 * coupon না থাকলে checkout-এ নিজে বসে") — the same role `?coupon=` already
 * plays for an abandoned-checkout recovery link, just reached by account
 * rather than by URL, so a signed-in shopper sees their discount even when
 * they came back to the site on their own.
 */
export const GET = withApi(
  { auth: "user", rateLimit: { action: "referral:friend-coupon", preset: "lenient" } },
  async ({ session }) => {
    await connectDB();

    const coupon = await Coupon.findOne({
      source: COUPON_SOURCE.REFERRAL,
      restrictedToUserId: session.user.id,
      status: CouponStatus.ACTIVE,
      usedCount: { $lt: 1 },
      endDate: { $gt: new Date() },
    })
      .select("code")
      .sort({ createdAt: -1 })
      .lean();

    return successResponse({ code: coupon?.code ?? null });
  },
);
