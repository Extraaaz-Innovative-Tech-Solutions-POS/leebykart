/**
 * Where the store's Plausible lives, worked out one way for everyone who
 * needs it: the storefront (the tracking script), the server (the Stats API)
 * and the settings form (which previews the script address). No server-only
 * imports, so the form can use it.
 */

export const PLAUSIBLE_CLOUD_URL = "https://plausible.io";

type PlausibleHostSettings = {
  plausibleSelfHosted?: boolean;
  plausibleBaseUrl?: string | null;
};

/** Plausible's site id is the bare hostname: no protocol, no trailing slash. */
export function normalizePlausibleDomain(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
}

/**
 * A self-hosted server's address as the browser will load it. A bare
 * `analytics.example.com` gets https:// — without a scheme the script tag
 * would resolve against the store's own path and load nothing.
 */
export function normalizePlausibleBaseUrl(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** The server to talk to: the admin's own when self-hosted, Plausible Cloud otherwise. */
export function plausibleBaseUrl(analytics?: PlausibleHostSettings | null): string {
  const own = analytics?.plausibleSelfHosted
    ? normalizePlausibleBaseUrl(analytics.plausibleBaseUrl)
    : "";
  return own || PLAUSIBLE_CLOUD_URL;
}

export function plausibleScriptSrc(baseUrl: string): string {
  return `${baseUrl}/js/script.js`;
}

/**
 * Why a connection test failed, as the settings page names it
 * (`admin.settings.analytics.plausible.test.<reason>`).
 */
export const PLAUSIBLE_CHECK_FAILURES = [
  "noDomain",
  "noServer",
  "unreachable",
  "keyOrDomain",
  "plan",
  "locked",
  "rateLimited",
  "notPlausible",
  "failed",
] as const;

export type PlausibleCheckFailure = (typeof PLAUSIBLE_CHECK_FAILURES)[number];

/**
 * What a test found. `stats`: the API key read the site's visitors. `script`:
 * no key is saved, so only the tracking script was fetched — visits count,
 * but Storify cannot show them.
 */
export type PlausibleCheck =
  | { ok: true; mode: "stats"; visitors: number }
  | { ok: true; mode: "script" }
  | { ok: false; reason: PlausibleCheckFailure };
