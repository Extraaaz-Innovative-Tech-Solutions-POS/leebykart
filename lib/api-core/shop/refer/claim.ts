import { ReferClaimRequest, ReferClaimResult } from "@/contracts/mobile/shop/v1/refer";
import { defineRoute } from "@/lib/api-core/registry";
import { normalizeTrackingCode } from "@/lib/affiliate/codes";
import { connectDB } from "@/lib/db";
import { getReferralSettings } from "@/lib/referral/settings";
import { claimReferral } from "@/lib/referral/referral";
import { TrackingCode, TRACKING_CODE_PROGRAM, TRACKING_CODE_STATUS } from "@/models";

/**
 * POST /refer/claim: the shopper app's own way to bind a referral — the
 * website reads the `storify_aff` cookie right after sign-up or sign-in,
 * but the app has no cookie at all, so it sends the code it was given
 * (typed, or opened from a deep link) directly instead. Every other rule is
 * the website's own `claimReferral` ("already_referred" idempotent,
 * "self" refused, "not_new_customer" refused).
 */
export const claimReferRoute = defineRoute({
  id: "refer.claim",
  method: "POST",
  path: "/refer/claim",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "referral:claim", preset: "moderate" },
  demo: "default",
  input: ReferClaimRequest,
  output: ReferClaimResult,
  handler: async ({ input, session }) => {
    await connectDB();

    const settings = await getReferralSettings();
    const code = normalizeTrackingCode(input.code);
    const trackingCode = await TrackingCode.findOne({
      code,
      program: TRACKING_CODE_PROGRAM.REFERRAL,
    })
      .select("ownerUserId code status")
      .lean();

    if (!trackingCode) return { outcome: "invalid_code" };
    if (!settings.enabled || trackingCode.status !== TRACKING_CODE_STATUS.ACTIVE) {
      return { outcome: "disabled" };
    }

    const result = await claimReferral({
      userId: session.user.id,
      userEmail: session.user.email,
      trackingCode,
    });

    return {
      outcome: result.outcome === "no_cookie" ? "invalid_code" : result.outcome,
      ...(result.couponCode ? { couponCode: result.couponCode } : {}),
    };
  },
});
