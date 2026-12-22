import "server-only";
import { withApi } from "@/lib/api/handler";
import { connectDB } from "@/lib/db";
import { successResponse } from "@/lib/api/response";
import { TrackingCode, TRACKING_CODE_PROGRAM, TRACKING_CODE_STATUS } from "@/models";
import { verifyAffiliateCookie, AFFILIATE_COOKIE_NAME } from "@/lib/affiliate/cookie";
import { claimReferral } from "@/lib/referral/referral";

/**
 * POST /api/referral/claim — on the website the friend banner
 * (`components/referral/friend-banner.tsx`) calls this on the first page a
 * signed-in friend opens; the app calls `/refer/claim` after sign-up or
 * sign-in. No body: the HttpOnly `storify_aff` cookie
 * travels on its own, and this route is the only thing that can read it (a
 * client script cannot, by design — see `lib/affiliate/cookie.ts`).
 *
 * Answers `{ outcome: "no_cookie" }` for the overwhelming majority of calls
 * (nobody clicked a referral link), and that is not an error: the caller
 * fires this unconditionally and never needs to know in advance whether
 * there is anything to claim.
 */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "referral:claim", preset: "moderate" } },
  async ({ request, session }) => {
    await connectDB();

    const cookie = request.cookies.get(AFFILIATE_COOKIE_NAME)?.value;
    const signed = verifyAffiliateCookie(cookie);
    if (!signed) return successResponse({ outcome: "no_cookie" });

    const trackingCode = await TrackingCode.findOne({
      _id: signed.trackingCodeId,
      program: TRACKING_CODE_PROGRAM.REFERRAL,
      status: TRACKING_CODE_STATUS.ACTIVE,
    })
      .select("ownerUserId code")
      .lean();
    if (!trackingCode) return successResponse({ outcome: "invalid_code" });

    const result = await claimReferral({
      userId: session.user.id,
      userEmail: session.user.email,
      trackingCode,
    });

    return successResponse(result);
  },
);
