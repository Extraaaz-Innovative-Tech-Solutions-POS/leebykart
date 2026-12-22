import "server-only";
import { getSettingsLean } from "@/models/settings.model";
import { COOKIE_CONSENT_MODES, type CookieConsentMode } from "@/lib/consent/regions";

const DEFAULT_COOKIE_CONSENT_MODE: CookieConsentMode = "regions";

export function normalizeCookieConsentMode(value: unknown): CookieConsentMode {
  return typeof value === "string" &&
    (COOKIE_CONSENT_MODES as readonly string[]).includes(value)
    ? (value as CookieConsentMode)
    : DEFAULT_COOKIE_CONSENT_MODE;
}

/**
 * The one reader for `analytics.cookieConsent` — `getSettingsLean()` is a
 * `.lean()` read, so a store saved before this field existed hands back
 * `undefined` rather than the schema's default (same reason
 * lib/affiliate/settings.ts normalizes on every read instead of trusting the
 * stored shape).
 */
export async function getCookieConsentMode(): Promise<CookieConsentMode> {
  const settings = await getSettingsLean();
  return normalizeCookieConsentMode(settings.analytics?.cookieConsent);
}
