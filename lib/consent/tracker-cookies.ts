/**
 * The first-party cookies the trackers this store loads write for
 * themselves: GA4/GTM's for analytics; Google Ads', Meta Pixel's and TikTok
 * Pixel's for marketing. Storify never writes any of them — the scripts do,
 * on the store's own domain — so a "no" has to remove them here, or an
 * earlier "yes" would keep identifying the visitor after it.
 *
 * Called by the banner when a choice withdraws a category it had granted,
 * and by `<StorefrontAnalytics>` on every page a category is denied on (a
 * consent that expired, or was withdrawn in another tab).
 */

const ANALYTICS_COOKIES = [/^_ga$/, /^_ga_/, /^_gid$/, /^_gat($|_)/];
const MARKETING_COOKIES = [/^_gcl_/, /^_fbp$/, /^_fbc$/, /^_ttp$/, /^_tt_/, /^ttcsid/];

/**
 * The host itself and every parent domain under it: GA4 writes `_ga` to the
 * highest domain it can (`.example.com` from `shop.example.com`), and a
 * cookie only goes away when deleted with the domain it was set on. A public
 * suffix (`co.uk`) is simply refused by the browser.
 */
function cookieDomains(hostname: string): string[] {
  if (!hostname.includes(".") || /^[\d.]+$/.test(hostname) || hostname.includes(":")) {
    return [];
  }
  const labels = hostname.split(".");
  return labels.slice(0, -1).map((_, index) => labels.slice(index).join("."));
}

export function clearTrackerCookies(which: { analytics: boolean; marketing: boolean }) {
  if (typeof document === "undefined") return;
  const patterns = [
    ...(which.analytics ? ANALYTICS_COOKIES : []),
    ...(which.marketing ? MARKETING_COOKIES : []),
  ];
  if (patterns.length === 0) return;

  const names = document.cookie
    .split(";")
    .map((pair) => pair.split("=")[0].trim())
    .filter((name) => name && patterns.some((pattern) => pattern.test(name)));
  const domains = cookieDomains(window.location.hostname);

  for (const name of names) {
    document.cookie = `${name}=; Max-Age=0; Path=/`;
    for (const domain of domains) {
      document.cookie = `${name}=; Max-Age=0; Path=/; Domain=${domain}`;
    }
  }
}

/**
 * A tracker already running on the page keeps running until it is gone:
 * GTM's own triggers, GA4's enhanced measurement and the Pixels' automatic
 * events don't ask Storify first. A reload is the one way to unload them;
 * exported on its own so a test can stand in for the navigation.
 */
export function reloadPage() {
  window.location.reload();
}
