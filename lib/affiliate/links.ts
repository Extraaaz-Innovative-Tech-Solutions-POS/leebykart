/**
 * The affiliate's share link: `/r/CODE`, or `/r/CODE?to=<path>` when they
 * picked a destination. Pure string building — no DB, no server-only import —
 * so the account page's link generator can preview it without a round trip,
 * and `/api/affiliate/me` builds the same string for the main code.
 */
import { appBaseUrl } from "@/lib/app-url";
import { sanitizeAffiliateRedirectPath } from "@/lib/affiliate/redirect-guard";

export function affiliateShareLink(code: string, to?: string | null): string {
  const base = `${appBaseUrl()}/r/${encodeURIComponent(code)}`;
  const safeTo = to ? sanitizeAffiliateRedirectPath(to) : null;
  return safeTo ? `${base}?to=${encodeURIComponent(safeTo)}` : base;
}
