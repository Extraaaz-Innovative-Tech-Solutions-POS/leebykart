/**
 * The `?to=` landing path on `/r/{code}` — the one piece of this feature an
 * anonymous visitor fully controls, which makes it the one piece worth
 * paranoia about. A `to` this store will not vouch for must never come back
 * as a `Location` header: that is an open redirect, and an affiliate link is
 * exactly the kind of URL people are trained to click without reading past
 * the first path segment.
 *
 * Accepted: a path that starts with exactly one `/` and resolves, under the
 * WHATWG URL algorithm, to the same origin it was resolved against — the
 * same algorithm a browser itself uses to turn a `Location` header into a
 * navigation, so nothing this function accepts can mean something different
 * to the browser than it does here. Rejected: `//host` and `/\host`
 * (protocol-relative — a leading backslash is folded to a slash by some
 * browsers), an embedded scheme (`/\t/javascript:...`), and anything with a
 * raw control character, which a few older browsers strip before parsing
 * and which would then change shape between this check and the navigation.
 */

const DUMMY_ORIGIN = "http://storify-redirect-guard.invalid";

/** The sanitized path (query and fragment kept), or `null` to fall back to home. */
export function sanitizeAffiliateRedirectPath(
  to: string | null | undefined,
): string | null {
  if (typeof to !== "string" || to.length === 0) return null;
  // Control characters (tab, CR, LF, …) are stripped by some browsers before
  // a URL is parsed, which would change what the string means between this
  // check and the actual navigation — rejected outright rather than guessed
  // at. A literal backslash is rejected too: `/\evil.com` is parsed by
  // several browsers as `//evil.com`, a protocol-relative URL.
  if (/[\u0000-\u001f\\]/.test(to)) return null;
  if (!to.startsWith("/") || to.startsWith("//")) return null;

  try {
    const resolved = new URL(to, DUMMY_ORIGIN);
    return resolved.origin === DUMMY_ORIGIN ? to : null;
  } catch {
    return null;
  }
}
