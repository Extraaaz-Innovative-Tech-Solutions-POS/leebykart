import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * The signed `/r/{code}` attribution cookie.
 *
 * `storify_aff` carries the click it was minted for — not a session, not a
 * lookup key — so the checkout that reads it later needs no round trip to
 * find out what it means: the tracking code and the click are IN the cookie,
 * HMAC-sealed so a shopper cannot edit either one to credit a different
 * affiliate. The owner's status and the code's are still re-checked at
 * resolve time (`resolveCheckoutAttribution`), since a click can outlive the
 * approval it was signed under.
 *
 * The signing key is derived from `BETTER_AUTH_SECRET` under a context
 * string of its own — the same one-purpose-per-token shape as
 * `lib/customers/unsubscribe-token.ts` — so a leaked cookie cannot be
 * replayed as any other kind of signed value this app hands out, and
 * rotating the secret retires every outstanding click the way it retires
 * every session.
 */

const COOKIE_VERSION = "v1";
const DERIVE_CONTEXT = "storify-affiliate-cookie";
const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/;

/** The attribution cookie itself: `v1.<trackingCodeId>.<clickId>.<issuedAt>.<hmac>`. */
export const AFFILIATE_COOKIE_NAME = "storify_aff";
/** A random, unsigned visitor id — de-duplicates clicks, nothing more. */
export const AFFILIATE_VISITOR_COOKIE_NAME = "storify_vid";

export const AFFILIATE_VISITOR_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

export interface SignedAffiliateClick {
  trackingCodeId: string;
  clickId: string;
  /** Seconds since epoch — matches the cookie's own granularity, not ms. */
  issuedAt: number;
}

function signingSecret(): string | undefined {
  const secret = process.env.BETTER_AUTH_SECRET;
  return secret && secret.trim() ? secret : undefined;
}

function derivedKey(secret: string): Buffer {
  return createHash("sha256").update(`${DERIVE_CONTEXT}:${secret}`).digest();
}

function payloadOf(trackingCodeId: string, clickId: string, issuedAt: number): string {
  return `${COOKIE_VERSION}.${trackingCodeId}.${clickId}.${issuedAt}`;
}

function hmacOf(payload: string, secret: string): string {
  return createHmac("sha256", derivedKey(secret)).update(payload).digest("base64url");
}

/**
 * The cookie value for a freshly logged click, or `undefined` when the app
 * has no secret to sign with (same fail-open-to-nothing rule as every other
 * signed link in this codebase: no secret, no token, never a crash).
 */
export function signAffiliateCookie(
  click: SignedAffiliateClick,
  secret: string | undefined = signingSecret(),
): string | undefined {
  if (!secret) return undefined;
  const payload = payloadOf(click.trackingCodeId, click.clickId, click.issuedAt);
  return `${payload}.${hmacOf(payload, secret)}`;
}

/**
 * The click a cookie value names, if it really was signed by this app and
 * is shaped the way a v1 cookie is. Callers that also need to enforce the
 * attribution window do it themselves (`resolveCheckoutAttribution`) — this
 * only answers "was this cookie forged, truncated or cut from something
 * else", not "is it still within its window".
 */
export function verifyAffiliateCookie(
  cookieValue: string | null | undefined,
  secret: string | undefined = signingSecret(),
): SignedAffiliateClick | null {
  if (!secret || typeof cookieValue !== "string" || !cookieValue) return null;

  const parts = cookieValue.split(".");
  if (parts.length !== 5) return null;
  const [version, trackingCodeId, clickId, issuedAtRaw, presented] = parts;
  if (version !== COOKIE_VERSION) return null;
  if (!OBJECT_ID_PATTERN.test(trackingCodeId) || !OBJECT_ID_PATTERN.test(clickId)) {
    return null;
  }
  const issuedAt = Number(issuedAtRaw);
  if (!Number.isInteger(issuedAt) || issuedAt <= 0) return null;

  const expected = hmacOf(payloadOf(trackingCodeId, clickId, issuedAt), secret);
  const presentedBuffer = Buffer.from(presented, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  // Both sides are base64url of a SHA-256 digest when the cookie is well
  // formed, so a wrong length alone already marks it tampered — checked
  // first because `timingSafeEqual` throws on a length mismatch instead of
  // answering false.
  if (presentedBuffer.length !== expectedBuffer.length) return null;
  return timingSafeEqual(presentedBuffer, expectedBuffer)
    ? { trackingCodeId, clickId, issuedAt }
    : null;
}

/** A fresh, unsigned visitor id — nothing to verify, it is never trusted. */
export function createVisitorId(): string {
  return randomBytes(16).toString("base64url");
}
