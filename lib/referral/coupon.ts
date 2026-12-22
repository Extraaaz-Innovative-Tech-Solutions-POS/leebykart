import { createCouponWithCode } from "@/lib/catalog/promotion-codes";
import "server-only";
import { randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { Coupon } from "@/models";
import { COUPON_SOURCE, CouponStatus, CouponType } from "@/models/coupon.model";
import type { ReferralSettings } from "@/lib/referral/settings";

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I — read aloud over chat
const CODE_LENGTH = 8;
const MAX_ATTEMPTS = 10;

function randomSuffix(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    out += CODE_CHARS[bytes[i]! % CODE_CHARS.length];
  }
  return out;
}

const FRIEND_COUPON_VALID_DAYS = 30;

/**
 * The friend's single-use, first-order-only discount, minted the moment a
 * referral is claimed. `restrictedToUserId` once the friend has an account;
 * `restrictedToEmail` is declared on the model for a guest path a later
 * session may add, but this function always has a `userId` today — claiming
 * requires being signed in.
 */
export async function createFriendCoupon(params: {
  referralId: Types.ObjectId;
  userId: Types.ObjectId;
  settings: Pick<ReferralSettings, "friendDiscount">;
  /** The currency the discount's cap and minimum are frozen in — the store's own. */
  currency: string;
  createdBy: string;
  now?: Date;
}) {
  // Recover a successful create whose subsequent referral save failed.
  const existing = await Coupon.findOne({ referralId: params.referralId, restrictedToUserId: params.userId });
  if (existing) return existing;
  const now = params.now ?? new Date();
  const endDate = new Date(now.getTime() + FRIEND_COUPON_VALID_DAYS * 24 * 60 * 60 * 1000);
  const currency = params.currency.toUpperCase();
  const maxDiscount = params.settings.friendDiscount.maxByCurrency[currency];
  const minOrderAmount = params.settings.friendDiscount.minOrderByCurrency[currency];

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      return await createCouponWithCode({
        _id: params.referralId,
        code: `REF-${randomSuffix()}`,
        label: "Referral friend discount",
        type: CouponType.PERCENTAGE,
        value: params.settings.friendDiscount.percent,
        ...(typeof maxDiscount === "number" ? { maxDiscount } : {}),
        ...(typeof minOrderAmount === "number" ? { minOrderAmount } : {}),
        usageLimit: 1,
        perUserLimit: 1,
        startDate: now,
        endDate,
        status: CouponStatus.ACTIVE,
        firstOrderOnly: true,
        fundedBy: "platform",
        listed: false,
        source: COUPON_SOURCE.REFERRAL,
        referralId: params.referralId,
        restrictedToUserId: params.userId,
        createdBy: params.createdBy,
      });
    } catch (error) {
      // A code already taken: draw another, same retry shape as
      // lib/orders/abandoned-offers.ts's `createOfferCoupon`.
      if ((error as { code?: number }).code === 11000) {
        const won = await Coupon.findById(params.referralId);
        if (won) return won;
        continue;
      }
      throw error;
    }
  }
  throw new Error("Could not generate a unique referral coupon code");
}
