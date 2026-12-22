import "server-only";
import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { getClientIP } from "@/lib/api/rate-limit-middleware";
import { getSettings } from "@/models/settings.model";
import { Affiliate, AFFILIATE_STATUS, TrackingCode, TRACKING_CODE_PROGRAM, TRACKING_CODE_STATUS } from "@/models";
import {
  buildLocalePath,
  resolveLocaleRouting,
} from "@/lib/i18n/locale-prefix";
import { isValidLocale, type Locale } from "@/config/i18n.config";
import { normalizeAffiliateSettings } from "@/lib/affiliate/settings";
import { normalizeTrackingCode } from "@/lib/affiliate/codes";
import { sanitizeAffiliateRedirectPath } from "@/lib/affiliate/redirect-guard";
import { isBotUserAgent } from "@/lib/affiliate/bot-detection";
import { getMarketingCookieConsent } from "@/lib/consent/marketing-cookie";
import { withPendingClick } from "@/lib/affiliate/pending-click";
import { normalizeReferralSettings } from "@/lib/referral/settings";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { isReferralCodeOpen } from "@/lib/referral/code";
import {
  AFFILIATE_COOKIE_NAME,
  AFFILIATE_VISITOR_COOKIE_MAX_AGE_SECONDS,
  AFFILIATE_VISITOR_COOKIE_NAME,
  createVisitorId,
  signAffiliateCookie,
} from "@/lib/affiliate/cookie";
import { hashClientIp, recordAffiliateClick } from "@/lib/affiliate/click-log";

/**
 * GET /r/{code} (rewritten here by proxy.ts, before locale handling) and
 * `?ref={code}` on any storefront URL (proxy.ts 302s that to here).
 *
 * Always answers 302 with `Cache-Control: no-store` — never JSON, never a
 * page — so a redirect-guard mistake can only ever send the visitor to the
 * wrong place, not render anything a bookmark or a crawler could index.
 * Every reason this might not credit anyone (the program is off, the code
 * is unknown or disabled, the owner is not approved, the visitor is a bot)
 * answers with exactly the same shape of redirect, so none of it is
 * distinguishable from outside by response size or shape — it just
 * silently sets no cookie and logs no click.
 */
export const GET = withApi<{ code: string }>(
  { rateLimit: { action: "affiliate:click", preset: "lenient" } },
  async ({ request, params }) => {
    const redirectTo = buildRedirectResponse;

    // The contract is "always a redirect" — never a JSON error, never a
    // thrown exception that would reach `withApi`'s own error envelope. A
    // database hiccup or a bug below must still send the visitor somewhere,
    // and the bare root is the one path that depends on nothing (not even
    // settings) to be correct.
    try {
      const settings = await getSettings();
      const routing = resolveLocaleRouting(settings.general);
      const requestedLocale = request.nextUrl.searchParams.get("__locale");
      const locale: Locale =
        requestedLocale &&
        isValidLocale(requestedLocale) &&
        routing.enabled.includes(requestedLocale)
          ? requestedLocale
          : routing.storeDefault;
      const homePath = buildLocalePath(locale, "/", routing.storeDefault);
      const to = request.nextUrl.searchParams.get("to");

      const affiliateSettings = normalizeAffiliateSettings(settings.affiliate);
      const referralSettings = normalizeReferralSettings(
        settings.referral,
        isLoyaltyOn(settings.orders),
      );
      if (!affiliateSettings.enabled && !referralSettings.enabled) {
        return redirectTo(homePath);
      }

      // Everything past here still answers with a redirect; only whether
      // it carries a cookie and logs a click changes.
      const target = sanitizeAffiliateRedirectPath(to) ?? homePath;

      const code = normalizeTrackingCode(params.code || "");
      const trackingCode = code
        ? await TrackingCode.findOne({ code }).lean()
        : null;
      // A code's own program decides which switch gates it — an affiliate
      // link still refuses while only Refer & Earn is on, and vice versa.
      const programEnabled =
        trackingCode?.program === TRACKING_CODE_PROGRAM.REFERRAL
          ? referralSettings.enabled
          : affiliateSettings.enabled;
      const codeIsUsable =
        Boolean(trackingCode) &&
        trackingCode!.status === TRACKING_CODE_STATUS.ACTIVE &&
        programEnabled;

      let ownerOk = false;
      if (codeIsUsable && trackingCode!.program === TRACKING_CODE_PROGRAM.AFFILIATE) {
        const affiliate = trackingCode!.affiliateId
          ? await Affiliate.findById(trackingCode!.affiliateId).select("status").lean()
          : null;
        ownerOk = Boolean(affiliate) && affiliate!.status === AFFILIATE_STATUS.APPROVED;
      } else if (codeIsUsable && trackingCode!.program === TRACKING_CODE_PROGRAM.REFERRAL) {
        // A referrer needs no approval (D4: anyone eligible gets a code) —
        // only the yearly cap (P2-2) can close it again.
        ownerOk = await isReferralCodeOpen(trackingCode!.ownerUserId);
      }

      if (!codeIsUsable || !ownerOk) {
        return redirectTo(target);
      }

      const userAgent = request.headers.get("user-agent");
      const isBot = isBotUserAgent(userAgent);
      const consent = await getMarketingCookieConsent(request);
      const consented = consent === "granted";

      // No consent: the click is logged with neither ipHash nor visitorId,
      // and no cookie of any kind is set.
      const visitorId = consented
        ? request.cookies.get(AFFILIATE_VISITOR_COOKIE_NAME)?.value || createVisitorId()
        : undefined;
      const ipHash = consented ? hashClientIp(getClientIP(request)) : undefined;
      const referrerHost = refererHostOf(request.headers.get("referer"));

      const { clickId } = await recordAffiliateClick({
        trackingCodeId: String(trackingCode!._id),
        code: trackingCode!.code,
        program: trackingCode!.program,
        landingPath: target,
        referrerHost,
        ipHash,
        userAgent: userAgent || undefined,
        visitorId,
        isBot,
      });

      // Not answered yet — for a first-time EU/UK visitor this click IS
      // their first request, so the banner can't have been seen. The signed
      // click rides the landing URL's fragment instead of a cookie, and the
      // banner claims it once marketing is granted (lib/affiliate/pending-click.ts).
      let landing = target;
      if (consent === "pending" && !isBot) {
        const signedClick = signAffiliateCookie({
          trackingCodeId: String(trackingCode!._id),
          clickId,
          issuedAt: Math.floor(Date.now() / 1000),
        });
        if (signedClick) landing = withPendingClick(target, signedClick);
      }

      const response = redirectTo(landing);
      if (consented && visitorId) {
        response.cookies.set(AFFILIATE_VISITOR_COOKIE_NAME, visitorId, {
          httpOnly: true,
          sameSite: "lax",
          secure: process.env.NODE_ENV === "production",
          path: "/",
          maxAge: AFFILIATE_VISITOR_COOKIE_MAX_AGE_SECONDS,
        });
      }
      // No cookie for a bot, and none without consent — everything else
      // (including a deduplicated repeat click) still refreshes "last
      // click" (D9): the window counts from the visitor's latest click,
      // not their first.
      if (consented && !isBot) {
        const cookieValue = signAffiliateCookie({
          trackingCodeId: String(trackingCode!._id),
          clickId,
          issuedAt: Math.floor(Date.now() / 1000),
        });
        if (cookieValue) {
          response.cookies.set(AFFILIATE_COOKIE_NAME, cookieValue, {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
            path: "/",
            maxAge: affiliateSettings.attributionWindowDays * 24 * 60 * 60,
          });
        }
      }
      return response;
    } catch (error) {
      console.error("Failed to serve an affiliate click:", error);
      return redirectTo("/");
    }
  },
);

/**
 * Relative on purpose: behind a reverse proxy `request.nextUrl.origin` is the
 * internal host (`https://localhost:3000` on the demo), and the browser
 * resolves this against the public origin it actually asked — the one the
 * cookie above was set on, too. `sanitizeAffiliateRedirectPath` already
 * judged the path the way the browser will resolve it, so it goes out as
 * given: run through `URL` instead, a `/.//host` would come out as `//host`.
 * Only characters a header can't carry raw (a space, anything non-ASCII, as
 * a Bengali slug or search would have) are percent-encoded, which no
 * `/`, `\` or `:` ever comes out of.
 */
function buildRedirectResponse(path: string) {
  const location = path.replace(/[^\x21-\x7e]+/g, encodeURIComponent);
  return new NextResponse(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}

function refererHostOf(referer: string | null): string | undefined {
  if (!referer) return undefined;
  try {
    return new URL(referer).hostname.slice(0, 255) || undefined;
  } catch {
    return undefined;
  }
}
