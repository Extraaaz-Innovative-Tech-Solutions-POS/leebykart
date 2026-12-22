import "server-only";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { successResponse } from "@/lib/api/response";
import { Referral } from "@/models";
import { getOrCreateReferralCode, rewardedInLastYear } from "@/lib/referral/code";
import { getReferralSettings } from "@/lib/referral/settings";
import { listReferralFriends } from "@/lib/referral/referral";
import { appBaseUrl } from "@/lib/app-url";
import { getStoreCurrency } from "@/lib/intl/server-currency";

/** The cap banner only shows once a referrer is this close to it. */
const CAP_WARNING_FRACTION = 0.8;

/**
 * GET /account/refer's data: the shopper's own code (minted on this call if
 * this is their first eligible visit — see `getOrCreateReferralCode`), the
 * friend's and the referrer's terms in the store's own currency and words,
 * their friends list, and the yearly cap only once they are close to it.
 */
export const GET = withApi(
  { auth: "user", rateLimit: { action: "referral:me", preset: "lenient" } },
  async ({ session }) => {
    await connectDB();

    const settings = await getReferralSettings();
    const result = await getOrCreateReferralCode(session.user.id);

    if (!result.eligible) {
      return successResponse({
        eligible: false,
        reason: result.reason,
        minDeliveredOrders: result.minDeliveredOrders,
        // Where the page sends a new verification link from.
        ...(result.reason === "unverified" ? { email: session.user.email } : {}),
      });
    }

    const [friends, rewardedThisYear] = await Promise.all([
      listReferralFriends(session.user.id),
      Referral.countDocuments({
        referrerUserId: session.user.id,
        ...rewardedInLastYear(),
      }),
    ]);

    // The configured origin, as the affiliate link and the mobile API's own
    // (lib/api-core/shop/refer/me.ts) use: behind a reverse proxy
    // `request.nextUrl.origin` is the internal host, `https://localhost:3000`.
    const link = `${appBaseUrl()}/r/${result.code}`;
    const showCap = rewardedThisYear / settings.yearlyCap >= CAP_WARNING_FRACTION;
    // Every order is in the store's one currency, so that is the reward a
    // referrer can earn; amounts left from another currency never pay.
    const rewardCurrency = (await getStoreCurrency()).code;

    return successResponse({
      eligible: true,
      code: result.code,
      link,
      friendPercent: settings.friendDiscount.percent,
      rewardType: settings.rewardType,
      rewardCurrency,
      rewardAmount: Number(settings.rewardByCurrency[rewardCurrency]) || 0,
      rewardPoints: settings.rewardPoints,
      friends,
      yearlyCap: showCap ? { limit: settings.yearlyCap, used: rewardedThisYear } : null,
    });
  },
);
