import "server-only";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { successResponse } from "@/lib/api/response";
import { Order, TrackingCode, TRACKING_CODE_PROGRAM, TRACKING_CODE_STATUS, User } from "@/models";
import { verifyAffiliateCookie, AFFILIATE_COOKIE_NAME } from "@/lib/affiliate/cookie";
import { getReferralSettings } from "@/lib/referral/settings";
import { firstNameOf } from "@/lib/referral/referral";

/**
 * GET /api/referral/banner — read client-side, once, by the storefront's
 * friend banner. `storify_aff` is HttpOnly (by design: a client script must
 * not be able to read or forge whose credit a purchase carries), so a tiny
 * client fetch to a server route is the only way the banner can know whose
 * name to show without making the whole `(store)` layout dynamic — the same
 * reasoning P0-3's cookie-consent banner already settled on for a different
 * per-visitor decision, just via a fetch here instead of a middleware cookie,
 * since this answer needs a referrer's name and an order-history check that
 * a plain response cookie can't cheaply carry.
 */
export const GET = withApi(
  { auth: "optional", rateLimit: { action: "referral:banner", preset: "lenient" } },
  async ({ request, session }) => {
    await connectDB();

    const cookie = request.cookies.get(AFFILIATE_COOKIE_NAME)?.value;
    const signed = verifyAffiliateCookie(cookie);
    if (!signed) return successResponse({ show: false });

    const settings = await getReferralSettings();
    if (!settings.enabled) return successResponse({ show: false });

    const trackingCode = await TrackingCode.findOne({
      _id: signed.trackingCodeId,
      program: TRACKING_CODE_PROGRAM.REFERRAL,
      status: TRACKING_CODE_STATUS.ACTIVE,
    })
      .select("ownerUserId")
      .lean();
    if (!trackingCode) return successResponse({ show: false });

    // Signed in: the referrer's own click (never shown their own banner), or
    // a shopper who already has at least one order (the spec's "signed in
    // with no orders" condition — this is a first-order perk).
    if (session) {
      if (String(trackingCode.ownerUserId) === String(session.user.id)) {
        return successResponse({ show: false });
      }
      const hasOrder = await Order.exists({ customerId: session.user.id });
      if (hasOrder) return successResponse({ show: false });
    }

    const referrer = await User.findById(trackingCode.ownerUserId).select("name").lean();
    const referrerFirstName = firstNameOf(referrer?.name);
    if (!referrerFirstName) return successResponse({ show: false });

    return successResponse({
      show: true,
      referrerFirstName,
      percent: settings.friendDiscount.percent,
      // A signed-in friend has an account to claim the referral for — the
      // banner does it (POST /api/referral/claim) instead of offering sign-up.
      signedIn: Boolean(session),
    });
  },
);
