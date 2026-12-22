/**
 * Whether the inbox's details panel is open beside the thread.
 *
 * The pick lives in a cookie so the server can draw the panel (or leave it
 * out) on the first byte, on every inbox (the shopper's, the admin's, the
 * seller's, the staff's) and on the next visit, instead of drawing it open and
 * closing it once the page has loaded. A plain preference, not httpOnly: the
 * thread header writes it from the browser. On when nothing is saved.
 */
export const INBOX_INFO_COOKIE = "storify_inbox_info";

/**
 * The width from which the panel sits beside the thread instead of over it.
 * Below it the thread would be left with under ~500px; the panel opens over
 * the thread there, and that is never remembered. Spelled out in the
 * `min-[1440px]:` classes of the inbox too, which Tailwind needs literally.
 */
export const INBOX_INFO_INLINE_QUERY = "(min-width: 1440px)";

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** The `document.cookie` string that remembers a pick. */
export function inboxInfoCookieString(open: boolean): string {
  return `${INBOX_INFO_COOKIE}=${open ? "1" : "0"}; path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
}

/**
 * Remember a pick in the browser. Cookies can be blocked (privacy modes,
 * sandboxed frames), in which case the pick simply is not kept past this page.
 */
export function saveInboxInfoOpen(open: boolean): void {
  try {
    document.cookie = inboxInfoCookieString(open);
  } catch {
    // Not remembered; the caller's own state still shows the pick.
  }
}

/** Anything but an explicit "0" is open: the panel is on unless it was closed. */
export function parseInboxInfoOpen(value: unknown): boolean {
  return value !== "0";
}
