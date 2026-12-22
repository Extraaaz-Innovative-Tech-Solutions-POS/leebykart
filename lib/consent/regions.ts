/**
 * Countries where the law requires a choice before a non-essential cookie:
 * the EU/EEA, the UK, Switzerland and Turkey (D13). France's CNIL counts an
 * affiliate tracking cookie as marketing, so this list gates that cookie too
 * — see lib/consent/marketing-cookie.ts.
 */
const CONSENT_REGION_COUNTRIES = new Set([
  // EU
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR",
  "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO",
  "SE", "SI", "SK",
  // EEA, non-EU
  "IS", "LI", "NO",
  // Named by D13 individually
  "GB", "CH", "TR",
]);

export function isConsentRegionCountry(country: string | null): boolean {
  return country !== null && CONSENT_REGION_COUNTRIES.has(country.toUpperCase());
}

export const COOKIE_CONSENT_MODES = ["off", "regions", "everyone"] as const;
export type CookieConsentMode = (typeof COOKIE_CONSENT_MODES)[number];

/**
 * Whether this visitor must choose before a non-essential cookie is set.
 * "regions" fails safe on an unknown country (no geo header at all) rather
 * than treating it as out of scope.
 */
export function consentApplies(
  mode: CookieConsentMode,
  country: string | null,
): boolean {
  if (mode === "off") return false;
  if (mode === "everyone") return true;
  return country === null || isConsentRegionCountry(country);
}
