import { ReferMe, type ReferFriend, type ReferFriendReward } from "@/contracts/mobile/shop/v1/refer";
import { defineRoute } from "@/lib/api-core/registry";
import { appBaseUrl } from "@/lib/app-url";
import { connectDB } from "@/lib/db";
import { getRawMessage } from "@/lib/i18n/raw-messages";
import { getStoreCurrency } from "@/lib/intl/server-currency";
import { getOrCreateReferralCode, rewardedInLastYear } from "@/lib/referral/code";
import { getReferralSettings } from "@/lib/referral/settings";
import { listReferralFriends, type ReferralFriendRow } from "@/lib/referral/referral";
import { buildReferralShareMessage } from "@/lib/referral/share-message";
import { Referral } from "@/models";
import { toMoney } from "../money";

/** The cap line only shows once a referrer is this close to it — the website's own threshold. */
const CAP_WARNING_FRACTION = 0.8;

function toReferFriendReward(
  reward: ReferralFriendRow["reward"],
  currency: { code: string; locale: string },
): ReferFriendReward | undefined {
  if (!reward?.type) return undefined;
  if (reward.type === "points") return { type: "points", points: Number(reward.amount) || 0 };
  return { type: "store_credit", amount: toMoney(reward.amount, reward.currency || currency.code) };
}

function toReferFriend(
  row: ReferralFriendRow,
  currency: { code: string; locale: string },
): ReferFriend {
  return {
    label: row.label,
    status: row.status,
    ...(row.reward ? { reward: toReferFriendReward(row.reward, currency) } : {}),
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

/**
 * GET /refer/me: the caller's own referral code, the terms, their friends,
 * and a ready-to-send share message — the website's own data
 * (`getOrCreateReferralCode`, `listReferralFriends`), minted on first call.
 */
export const myReferRoute = defineRoute({
  id: "refer.me.get",
  method: "GET",
  path: "/refer/me",
  auth: "user",
  cache: { kind: "private" },
  output: ReferMe,
  handler: async ({ session, locale }): Promise<ReferMe> => {
    await connectDB();
    const settings = await getReferralSettings();
    const result = await getOrCreateReferralCode(session.user.id);

    if (!result.eligible) {
      return {
        eligible: false,
        reason: result.reason,
        ...(result.minDeliveredOrders != null
          ? { minDeliveredOrders: result.minDeliveredOrders }
          : {}),
      };
    }

    const [friends, rewardedThisYear, currency] = await Promise.all([
      listReferralFriends(session.user.id),
      Referral.countDocuments({
        referrerUserId: session.user.id,
        ...rewardedInLastYear(),
      }),
      getStoreCurrency(),
    ]);

    const link = `${appBaseUrl()}/r/${result.code}`;
    const template = getRawMessage(locale, "account.refer.shareMessage");
    const shareText = buildReferralShareMessage({
      template,
      percent: settings.friendDiscount.percent,
      link,
    });
    const showCap = rewardedThisYear / settings.yearlyCap >= CAP_WARNING_FRACTION;

    return {
      eligible: true,
      code: result.code,
      link,
      shareText,
      friendPercent: settings.friendDiscount.percent,
      rewardType: settings.rewardType,
      ...(settings.rewardType === "points"
        ? { rewardPoints: settings.rewardPoints }
        : { reward: toMoney(settings.rewardByCurrency[currency.code] ?? 0, currency) }),
      friends: friends.map((row) => toReferFriend(row, currency)),
      ...(showCap ? { yearlyCap: { limit: settings.yearlyCap, used: rewardedThisYear } } : {}),
    };
  },
});
