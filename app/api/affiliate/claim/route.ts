import "server-only";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { getClientIP } from "@/lib/api/rate-limit-middleware";
import { getSettings } from "@/models/settings.model";
import { AffiliateClick } from "@/models";
import { normalizeAffiliateSettings } from "@/lib/affiliate/settings";
import { getMarketingCookieConsent } from "@/lib/consent/marketing-cookie";
import { hashClientIp } from "@/lib/affiliate/click-log";
import {
  AFFILIATE_COOKIE_NAME,
  AFFILIATE_VISITOR_COOKIE_MAX_AGE_SECONDS,
  AFFILIATE_VISITOR_COOKIE_NAME,
  createVisitorId,
  verifyAffiliateCookie,
} from "@/lib/affiliate/cookie";

/**
 * A pending click is for the visit it came with, not a voucher: one older
 * than a day is refused even when its attribution window is longer.
 */
const PENDING_CLICK_MAX_AGE_SECONDS = 24 * 60 * 60;

/**
 * POST /api/affiliate/claim — `{ click }`: the signed click the click route
 * handed a not-yet-consented visitor in the landing URL's fragment
 * (lib/affiliate/pending-click.ts). The banner posts it right after the
 * visitor grants marketing, and this sets the `storify_aff` and
 * `storify_vid` cookies the click route would have set had consent already
 * been given — with the click's own `issuedAt`, so the attribution window
 * still counts from the click, not from the claim.
 *
 * Re-checks consent from the request's own `storify_consent` cookie; the
 * banner's word for it is never enough. Everything else that could make the
 * click uncreditable (the code, its owner, the program) is re-checked at
 * checkout by `resolveCheckoutAttribution`, the same as for any cookie.
 */
export const POST = withApi(
  { rateLimit: { action: "affiliate:claim", preset: "lenient" } },
  async ({ request }) => {
    const body = await request.json().catch(() => null);
    const signedClick: unknown = body?.click;
    if (typeof signedClick !== "string") return successResponse({ claimed: false });

    if ((await getMarketingCookieConsent(request)) !== "granted") {
      return successResponse({ claimed: false });
    }
    const click = verifyAffiliateCookie(signedClick);
    if (!click) return successResponse({ claimed: false });

    const ageSeconds = Math.floor(Date.now() / 1000) - click.issuedAt;
    const settings = await getSettings();
    const windowSeconds =
      normalizeAffiliateSettings(settings.affiliate).attributionWindowDays * 24 * 60 * 60;
    if (ageSeconds < 0 || ageSeconds > PENDING_CLICK_MAX_AGE_SECONDS || ageSeconds >= windowSeconds) {
      return successResponse({ claimed: false });
    }

    // The click was logged anonymous; with consent now given it gets the
    // visitor id and IP hash a consented click carries, so the next click
    // from this visitor de-duplicates against it.
    const visitorId =
      request.cookies.get(AFFILIATE_VISITOR_COOKIE_NAME)?.value || createVisitorId();
    const ipHash = hashClientIp(getClientIP(request));
    await AffiliateClick.updateOne(
      { _id: click.clickId, visitorId: { $exists: false } },
      { $set: ipHash ? { visitorId, ipHash } : { visitorId } },
    );

    const response = successResponse({ claimed: true });
    const cookie = {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: process.env.NODE_ENV === "production",
      path: "/",
    };
    response.cookies.set(AFFILIATE_VISITOR_COOKIE_NAME, visitorId, {
      ...cookie,
      maxAge: AFFILIATE_VISITOR_COOKIE_MAX_AGE_SECONDS,
    });
    response.cookies.set(AFFILIATE_COOKIE_NAME, signedClick, {
      ...cookie,
      maxAge: windowSeconds - ageSeconds,
    });
    return response;
  },
);
