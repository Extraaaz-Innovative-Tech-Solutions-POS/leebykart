/**
 * An affiliate or referral click from a visitor who hasn't answered the
 * cookie banner yet. The click route may not set `storify_aff` before
 * consent, and the click is that visitor's very first request — so instead
 * of dropping the credit, it hands the signed click back in the landing
 * URL's fragment (`#storify_click=<signed value>`), which no cookie, no
 * storage and no server ever sees. The banner keeps it in memory only and
 * trades it for the real cookie (`POST /api/affiliate/claim`) the moment
 * the visitor grants marketing; any other answer throws it away.
 *
 * Memory survives the storefront's client-side navigation but not a full
 * reload — a visitor who reloads before answering loses the credit, the
 * price of storing nothing before consent.
 */

export const PENDING_CLICK_FRAGMENT_KEY = "storify_click";
export const AFFILIATE_CLAIMED_EVENT = "storify:affiliate-claimed";

/**
 * The landing path with the signed click in its fragment. A path that
 * already carries a fragment of its own keeps it, and the click goes
 * uncredited — a link to a page anchor is rare, and replacing the anchor
 * would break the link the affiliate shared.
 */
export function withPendingClick(path: string, signedClick: string): string {
  if (path.includes("#")) return path;
  return `${path}#${PENDING_CLICK_FRAGMENT_KEY}=${signedClick}`;
}

/** The signed click in a `location.hash`, or `null`. */
export function readPendingClick(hash: string): string | null {
  const match = new RegExp(`^#${PENDING_CLICK_FRAGMENT_KEY}=([A-Za-z0-9._-]+)$`).exec(hash);
  return match ? match[1] : null;
}

let pendingClick: string | null = null;

/**
 * Moves a pending click out of the address bar into memory, so it can't be
 * bookmarked or shared on, and leaves the URL exactly as the affiliate link
 * meant it. Keeps the router's own history state.
 */
export function takePendingClickFromUrl() {
  if (typeof window === "undefined") return;
  const signedClick = readPendingClick(window.location.hash);
  if (!signedClick) return;
  pendingClick = signedClick;
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, "", `${pathname}${search}`);
}

export function hasPendingClick() {
  return pendingClick !== null;
}

export function dropPendingClick() {
  pendingClick = null;
}

/**
 * Trades the pending click for the attribution cookie. Called only once
 * `storify_consent` already says marketing is granted — the route checks
 * that cookie again itself, and refuses without it.
 */
export async function claimPendingClick() {
  const signedClick = pendingClick;
  pendingClick = null;
  if (!signedClick) return;
  try {
    const res = await fetch("/api/affiliate/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ click: signedClick }),
    });
    const json = await res.json().catch(() => null);
    if (json?.data?.claimed) window.dispatchEvent(new Event(AFFILIATE_CLAIMED_EVENT));
  } catch {
    // A network failure costs one click's credit, never the page.
  }
}
