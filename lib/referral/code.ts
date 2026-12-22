import { createTrackingCode } from "@/lib/catalog/promotion-codes";
import "server-only";
import { Types } from "mongoose";
import {
  Affiliate,
  Order,
  Referral,
  REFERRAL_STATUS,
  TrackingCode,
  TRACKING_CODE_PROGRAM,
  TRACKING_CODE_STATUS,
  User,
} from "@/models";
import { ORDER_STATUS, USER_ROLES } from "@/config/app.config";
import { generateTrackingCode } from "@/lib/affiliate/codes";
import { getReferralSettings } from "@/lib/referral/settings";

/** Why `/account/refer` shows one line instead of a code, as a stable word for i18n. */
export type ReferralIneligibleReason =
  | "disabled"
  | "staff"
  | "affiliate"
  | "unverified"
  | "minDeliveredOrders";

export type ReferralCodeResult =
  | { eligible: true; code: string }
  | { eligible: false; reason: ReferralIneligibleReason; minDeliveredOrders?: number };

/**
 * Whether `userId` may hold a referral link at all — D4 ("affiliate-রা
 * referral program-এ নেই") plus the spec's own minimum.
 *
 * Phone verification is part of the spec's rule ("a verified email or
 * phone") but this codebase has no phone-verification field at all — `User`
 * only ever gained `emailVerified`/`emailVerifiedAt` (confirmed by reading
 * `models/user.model.ts`). Checked on email alone until a phone-verification
 * mechanism exists to check against; noted in this session's notes as a
 * deviation, not silently dropped.
 */
async function checkEligibility(
  user: { _id: Types.ObjectId; role?: string; roles?: string[]; emailVerified?: boolean },
  minDeliveredOrders: number,
): Promise<ReferralCodeResult | null> {
  const isStaff =
    (user.role && user.role !== USER_ROLES.CUSTOMER) ||
    (user.roles?.some((role) => role !== USER_ROLES.CUSTOMER) ?? false);
  if (isStaff) return { eligible: false, reason: "staff" };

  const isAffiliate = await Affiliate.exists({ userId: user._id });
  if (isAffiliate) return { eligible: false, reason: "affiliate" };

  if (!user.emailVerified) return { eligible: false, reason: "unverified" };

  if (minDeliveredOrders > 0) {
    const deliveredCount = await Order.countDocuments({
      customerId: user._id,
      status: ORDER_STATUS.DELIVERED,
    });
    if (deliveredCount < minDeliveredOrders) {
      return { eligible: false, reason: "minDeliveredOrders", minDeliveredOrders };
    }
  }

  return null;
}

/**
 * The referral code for a signed-in customer: their existing one, or a fresh
 * one minted on this, their first eligible visit to `/account/refer`. Never
 * mints two — `TrackingCode`'s referral-only unique owner index serializes
 * first visits without restricting an affiliate's multiple share links.
 */
export async function getOrCreateReferralCode(userId: string): Promise<ReferralCodeResult> {
  const settings = await getReferralSettings();
  if (!settings.enabled) return { eligible: false, reason: "disabled" };
  if (!Types.ObjectId.isValid(userId)) return { eligible: false, reason: "staff" };

  const existing = await TrackingCode.findOne({
    ownerUserId: userId,
    program: TRACKING_CODE_PROGRAM.REFERRAL,
  }).lean();

  const user = await User.findById(userId)
    .select("name email role roles emailVerified")
    .lean<{
      _id: Types.ObjectId;
      name?: string;
      email?: string;
      role?: string;
      roles?: string[];
      emailVerified?: boolean;
    } | null>();
  if (!user) return { eligible: false, reason: "staff" };

  const ineligible = await checkEligibility(user, settings.referrerMinDeliveredOrders);
  if (ineligible) return ineligible;
  if (existing) return { eligible: true, code: existing.code };

  const code = await generateTrackingCode(user.name || user.email || "FRIEND");
  try {
    await createTrackingCode({
      code,
      program: TRACKING_CODE_PROGRAM.REFERRAL,
      ownerUserId: user._id,
      status: TRACKING_CODE_STATUS.ACTIVE,
    });
  } catch (error) {
    // Lost a race with another request for the same first visit — read back
    // whichever one won rather than erroring on the page.
    if ((error as { code?: number }).code === 11000) {
      const won = await TrackingCode.findOne({
        ownerUserId: user._id,
        program: TRACKING_CODE_PROGRAM.REFERRAL,
      }).lean();
      if (won) return { eligible: true, code: won.code };
    }
    throw error;
  }
  return { eligible: true, code };
}

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export function rewardedInLastYear(now = new Date()) {
  const since = new Date(now.getTime() - YEAR_MS);
  return {
    status: REFERRAL_STATUS.REWARDED,
    $or: [
      { "reward.issuedAt": { $gte: since } },
      { "reward.issuedAt": { $exists: false }, createdAt: { $gte: since } },
    ],
  };
}

/** Re-check an existing code's owner, including changes made since minting. */
export async function isReferralOwnerEligible(ownerUserId: unknown): Promise<boolean> {
  if (!ownerUserId || !Types.ObjectId.isValid(String(ownerUserId))) return false;
  const settings = await getReferralSettings();
  if (!settings.enabled) return false;
  const user = await User.findById(String(ownerUserId)).select("role roles emailVerified").lean();
  return Boolean(user && !(await checkEligibility(user, settings.referrerMinDeliveredOrders)));
}

/**
 * The yearly cap: once a referrer has `yearlyCap` rewarded referrals in the
 * last 365 days, their code stops crediting new friends — every caller (the
 * click route, `resolveCheckoutAttribution`, `/account/refer`) already goes
 * through this one function, so this is the only place P2-2 had to touch to
 * fill it in.
 */
export async function isReferralCodeOpen(ownerUserId: unknown): Promise<boolean> {
  if (!(await isReferralOwnerEligible(ownerUserId))) return false;

  const settings = await getReferralSettings();
  const rewardedCount = await Referral.countDocuments({
    referrerUserId: new Types.ObjectId(String(ownerUserId)),
    ...rewardedInLastYear(),
  });
  return rewardedCount < settings.yearlyCap;
}
