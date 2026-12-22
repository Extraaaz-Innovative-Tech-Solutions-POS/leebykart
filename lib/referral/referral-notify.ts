import "server-only";
import { Types } from "mongoose";
import { User, getSettings } from "@/models";
import {
  notifyReferralRewardCancelled,
  notifyReferralRewardEarned,
} from "@/lib/notifications/notifications";
import {
  sendReferralRewardEmail,
  sendReferralRefundCancelledEmail,
  sendFriendCouponEmail,
} from "@/lib/email/referral-emails";
import { appBaseUrl } from "@/lib/app-url";

/**
 * Referral notifications (P2-3, type "referral"): only what the spec names
 * leaves `/account/refer` — a reward landing, a friend's refund cancelling
 * one, and the friend's own one-time discount code. Everything else about a
 * referral's lifecycle is shown on that page, never pushed.
 */

async function userContact(userId: unknown) {
  if (!userId || !Types.ObjectId.isValid(String(userId))) return null;
  return User.findById(userId).select("name email").lean<{ name?: string; email?: string } | null>();
}

export async function notifyReferralRewarded(referral: {
  _id: unknown;
  referrerUserId: unknown;
  reward?: { type?: string; amount?: number; currency?: string } | null;
}): Promise<void> {
  const reward = referral.reward;
  if (!reward?.type || !(reward.amount! > 0)) return;
  const referralId = String(referral._id);
  const rewardType = reward.type as "store_credit" | "points";

  // One notice, on the channels Settings → Notifications → Referrals switches
  // on (bell, push, text); the email is this referral template, not the
  // generic notice. There used to be a second, unswitchable notice as well,
  // so a reward arrived twice.
  await notifyReferralRewardEarned(
    {
      referrerUserId: String(referral.referrerUserId),
      rewardType,
      amount: rewardType === "store_credit" ? reward.amount : undefined,
      currency: rewardType === "store_credit" ? reward.currency : undefined,
      points: rewardType === "points" ? reward.amount : undefined,
      referralId,
      at: new Date(),
    },
    {
      email: async (contact) => {
        if (!contact.email) return false;
        await sendReferralRewardEmail(
          {
            to: contact.email,
            customerName: contact.name,
            reward: { type: rewardType, amount: reward.amount!, currency: reward.currency },
            accountUrl: `${appBaseUrl()}/account/refer`,
          },
          await getSettings(),
          `referral-reward:${referralId}`,
        );
        return true;
      },
    },
  );
}

export async function notifyReferralRefundCancelled(referral: {
  _id: unknown;
  referrerUserId: unknown;
}): Promise<void> {
  const referralId = String(referral._id);
  // One notice, as `notifyReferralRewarded`.
  await notifyReferralRewardCancelled(
    {
      referrerUserId: String(referral.referrerUserId),
      reason: "order_refunded",
      referralId,
      at: new Date(),
    },
    {
      email: async (contact) => {
        if (!contact.email) return false;
        await sendReferralRefundCancelledEmail(
          { to: contact.email, customerName: contact.name, accountUrl: `${appBaseUrl()}/account/refer` },
          await getSettings(),
          `referral-refund-cancelled:${referralId}`,
        );
        return true;
      },
    },
  );
}

/** To the friend, once, right after their account (and coupon) exists. */
export async function notifyFriendCoupon(params: {
  userId: unknown;
  couponCode: string;
  percent: number;
}): Promise<void> {
  const friend = await userContact(params.userId);
  if (!friend?.email) return;
  const settings = await getSettings();
  await sendFriendCouponEmail(
    {
      to: friend.email,
      customerName: friend.name,
      couponCode: params.couponCode,
      percent: params.percent,
      shopUrl: appBaseUrl(),
    },
    settings,
    `referral-friend-coupon:${params.couponCode}`,
  );
}
