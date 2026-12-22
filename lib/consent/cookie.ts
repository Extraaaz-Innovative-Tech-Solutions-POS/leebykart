/**
 * The visitor's own consent choice: `storify_consent`, a plain (not signed,
 * not HttpOnly) first-party cookie — the banner writes and reads it directly
 * via `document.cookie`, and the server reads the same bytes off the
 * request. Not a secret and not security-sensitive, unlike the affiliate
 * attribution cookie (lib/affiliate/cookie.ts), which is HMAC-signed because
 * it carries money.
 *
 * Value shape: `v1.<analytics 0|1>.<marketing 0|1>`. Parsed by this one
 * function on both sides so a format change only happens here.
 */
export const CONSENT_COOKIE_NAME = "storify_consent";
export const CONSENT_COOKIE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60; // 6 months

export interface ConsentChoice {
  analytics: boolean;
  marketing: boolean;
}

const COOKIE_PATTERN = /^v1\.([01])\.([01])$/;

/**
 * A display-only hint, written by `proxy.ts` on every storefront page
 * response: "1" when consent applies to this visitor (their region, under
 * the store's current mode), "0" otherwise. The client reads it to decide
 * whether to show the banner and what `getAnalyticsConsent()` should default
 * to — without a page re-render or a fetch, since the value already exists
 * in `document.cookie` by the time any script on the page runs. It is never
 * the real gate: `lib/consent/marketing-cookie.ts` re-derives the same
 * answer server-side, from the request it actually has in hand, every time.
 */
export const CONSENT_SCOPE_COOKIE_NAME = "storify_consent_scope";

export function serializeConsentCookie(choice: ConsentChoice): string {
  return `v1.${choice.analytics ? "1" : "0"}.${choice.marketing ? "1" : "0"}`;
}

/** `null` for a missing, foreign-version or malformed value — never a guess. */
export function parseConsentCookie(
  value: string | null | undefined,
): ConsentChoice | null {
  if (!value) return null;
  const match = COOKIE_PATTERN.exec(value);
  if (!match) return null;
  return { analytics: match[1] === "1", marketing: match[2] === "1" };
}
