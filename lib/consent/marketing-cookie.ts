import "server-only";
import type { NextRequest } from "next/server";
import { consentApplies } from "@/lib/consent/regions";
import { getVisitorCountry } from "@/lib/consent/visitor-country";
import { getCookieConsentMode } from "@/lib/consent/settings";
import { CONSENT_COOKIE_NAME, parseConsentCookie } from "@/lib/consent/cookie";

/**
 * Where this visitor stands on marketing cookies — the affiliate attribution
 * cookie here, an ad pixel elsewhere. An answer of their own always wins,
 * wherever they are: the footer's Cookie settings is open to every visitor,
 * and the Pixels already obey a "no" from one consent never applied to
 * (lib/analytics/events.ts). Without one: "granted" when consent does not
 * apply to them (mode off, or their country is out of scope), and "pending"
 * when it does — the one state the click route can still hold a credit for
 * (lib/affiliate/pending-click.ts).
 */
export type MarketingCookieConsent = "granted" | "denied" | "pending";

export async function getMarketingCookieConsent(
  request: NextRequest,
): Promise<MarketingCookieConsent> {
  const choice = parseConsentCookie(
    request.cookies.get(CONSENT_COOKIE_NAME)?.value,
  );
  if (choice) return choice.marketing ? "granted" : "denied";

  const mode = await getCookieConsentMode();
  const country = getVisitorCountry(request.headers);
  return consentApplies(mode, country) ? "pending" : "granted";
}

/** Whether a marketing cookie may be set for this visitor right now. */
export async function canSetMarketingCookie(
  request: NextRequest,
): Promise<boolean> {
  return (await getMarketingCookieConsent(request)) === "granted";
}
