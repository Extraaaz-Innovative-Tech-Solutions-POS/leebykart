import "server-only";

/** The one method this needs from either `NextRequest.headers` or the `next/headers` `headers()` store. */
interface HeaderReader {
  get(name: string): string | null;
}

const UNKNOWN_COUNTRY_CODES = new Set(["XX", "T1", "ZZ"]);

/**
 * The country headers edge networks add on their own: Vercel, Cloudflare,
 * AWS CloudFront (once its origin request policy forwards it) and Google App
 * Engine. `GEO_COUNTRY_HEADER` puts a self-hosted proxy's own header first —
 * nginx's GeoIP2 module, Caddy or Traefik geo plugins, a load balancer.
 */
const EDGE_COUNTRY_HEADERS = [
  "x-vercel-ip-country",
  "cf-ipcountry",
  "cloudfront-viewer-country",
  "x-appengine-country",
];

function countryHeaders(): string[] {
  const custom = process.env.GEO_COUNTRY_HEADER?.trim().toLowerCase();
  return custom ? [custom, ...EDGE_COUNTRY_HEADERS] : EDGE_COUNTRY_HEADERS;
}

/**
 * The visitor's ISO country, from the first of those headers that names one.
 * `null` when none does — absent, or one of the placeholders a CDN sends for
 * "couldn't tell" (Cloudflare's `XX`, or `T1` for a Tor exit) — which
 * consentApplies's fail-safe "regions" branch treats as in scope. The admin
 * Analytics tab says so when the admin's own request arrives without one
 * (`_meta.consentGeo`).
 */
export function getVisitorCountry(headers: HeaderReader): string | null {
  for (const name of countryHeaders()) {
    const country = headers.get(name)?.trim().toUpperCase();
    if (country && country.length === 2 && !UNKNOWN_COUNTRY_CODES.has(country)) {
      return country;
    }
  }
  return null;
}
