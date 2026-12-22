import "server-only";
import { connectDB } from "@/lib/db";
import { getSettingsLean } from "@/models";
import type { IAnalyticsSettings } from "@/models/settings.model";
import { resolveAnalyticsConfig } from "@/lib/settings/credentials";
import {
  normalizePlausibleBaseUrl,
  normalizePlausibleDomain,
  plausibleBaseUrl,
  plausibleScriptSrc,
  type PlausibleCheck,
  type PlausibleCheckFailure,
} from "@/lib/analytics/plausible-config";
import type {
  TrafficAggregate,
  TrafficBreakdownRow,
  TrafficOverview,
  TrafficPoint,
  TrafficQuery,
} from "@/lib/analytics/traffic-overview";

/** Plausible is a third party on the critical path of a page; never wait forever. */
const PLAUSIBLE_TIMEOUT_MS = 6000;

const BREAKDOWN_LIMIT = 10;

/** Where the store's Plausible stats live. */
export interface PlausibleSite {
  baseUrl: string;
  domain: string;
  apiKey: string;
}

/** The store's Plausible site, or null until both a domain and an API key are set. */
export function resolvePlausibleSite(
  analytics?: Partial<IAnalyticsSettings> | null,
): PlausibleSite | null {
  const domain = normalizePlausibleDomain(analytics?.plausibleDomain);
  // DB value wins; PLAUSIBLE_API_KEY env is the fallback.
  const apiKey = resolveAnalyticsConfig(analytics).plausibleApiKey;
  if (!domain || !apiKey) return null;
  return { baseUrl: plausibleBaseUrl(analytics), domain, apiKey };
}

/**
 * GET one Plausible v1 stats endpoint (`aggregate`, `timeseries`, `breakdown`,
 * `realtime/visitors`) for the site. The caller picks the caching.
 */
export function fetchPlausibleStats(
  site: PlausibleSite,
  endpoint: string,
  query: string,
  init: Pick<RequestInit, "cache" | "next">,
): Promise<Response> {
  const siteId = `site_id=${encodeURIComponent(site.domain)}`;
  return fetch(
    `${site.baseUrl}/api/v1/stats/${endpoint}?${siteId}${query ? `&${query}` : ""}`,
    {
      ...init,
      headers: { Authorization: `Bearer ${site.apiKey}` },
      signal: AbortSignal.timeout(PLAUSIBLE_TIMEOUT_MS),
    },
  );
}

const failed = (reason: PlausibleCheckFailure): PlausibleCheck => ({
  ok: false,
  reason,
});

/**
 * Settings → Analytics' Test connection: can this store reach its Plausible
 * with the saved settings? With an API key, one 30-day visitors read — the
 * same call the Traffic page makes, so a pass means the charts will fill.
 * Without one, only the tracking script is fetched: visits count, but the
 * domain cannot be checked.
 *
 * Plausible answers a wrong key and a domain it does not hold with the same
 * 401, so the two are one reason. A 402 is either a plan without the Stats
 * API or a site locked for a lapsed subscription; only the text tells them apart.
 */
export async function checkPlausibleConnection(
  analytics?: Partial<IAnalyticsSettings> | null,
): Promise<PlausibleCheck> {
  const domain = normalizePlausibleDomain(analytics?.plausibleDomain);
  if (!domain) return failed("noDomain");
  if (
    analytics?.plausibleSelfHosted &&
    !normalizePlausibleBaseUrl(analytics.plausibleBaseUrl)
  ) {
    return failed("noServer");
  }
  const baseUrl = plausibleBaseUrl(analytics);
  const apiKey = resolveAnalyticsConfig(analytics).plausibleApiKey;

  if (!apiKey) {
    try {
      const response = await fetch(plausibleScriptSrc(baseUrl), {
        cache: "no-store",
        signal: AbortSignal.timeout(PLAUSIBLE_TIMEOUT_MS),
      });
      const type = response.headers.get("content-type") ?? "";
      return response.ok && type.includes("javascript")
        ? { ok: true, mode: "script" }
        : failed("notPlausible");
    } catch {
      return failed("unreachable");
    }
  }

  let response: Response;
  try {
    const today = new Date().toISOString().slice(0, 10);
    response = await fetchPlausibleStats(
      { baseUrl, domain, apiKey },
      "aggregate",
      `period=30d&date=${today}&metrics=visitors`,
      { cache: "no-store" },
    );
  } catch {
    return failed("unreachable");
  }

  if (response.ok) {
    const body = (await response.json().catch(() => null)) as {
      results?: { visitors?: { value?: unknown } };
    } | null;
    const visitors = body?.results?.visitors?.value;
    return typeof visitors === "number"
      ? { ok: true, mode: "stats", visitors }
      : failed("notPlausible");
  }
  if (response.status === 401) return failed("keyOrDomain");
  if (response.status === 402) {
    const text = await response.text().catch(() => "");
    return failed(/locked/i.test(text) ? "locked" : "plan");
  }
  if (response.status === 429) return failed("rateLimited");
  if (response.status === 404 || response.status === 405) {
    return failed("notPlausible");
  }
  return failed("failed");
}

async function loadStoreSite(): Promise<PlausibleSite | null> {
  await connectDB();
  const settings = await getSettingsLean();
  return resolvePlausibleSite(settings.analytics);
}

/** One live stats read; null when Plausible errors, times out or is unreachable. */
async function readLiveStats<T>(
  site: PlausibleSite,
  endpoint: string,
  query: string,
): Promise<T | null> {
  try {
    const response = await fetchPlausibleStats(site, endpoint, query, {
      cache: "no-store",
    });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}

/**
 * Plausible's v1 API has no "all time" period. Its own launch year is the
 * floor of a custom range instead, so no day with traffic falls outside it.
 */
const ALL_TIME_START = "2019-01-01";

const isAllTime = (query: TrafficQuery) =>
  "period" in query && query.period === "all";

/**
 * Plausible's period parameters. Rolling windows (day/7d/30d) carry today's
 * date explicitly so a CE instance anchors them to today instead of its own
 * default and does not miss same-day data.
 */
function plausiblePeriod(query: TrafficQuery): string {
  const today = new Date().toISOString().slice(0, 10);
  if ("from" in query) {
    // Only the `day` period is read by the hour: a custom range of one day
    // comes back as a single bucket, a chart of one point.
    return query.from === query.to
      ? `period=day&date=${query.from}`
      : `period=custom&date=${query.from},${query.to}`;
  }
  const { period } = query;
  if (period === "all") {
    return `period=custom&date=${ALL_TIME_START},${today}`;
  }
  if (period === "day" || period === "7d" || period === "30d") {
    return `period=${period}&date=${today}`;
  }
  return `period=${period}`;
}

/** All time is drawn by the month, from the first month with traffic. */
function dropLeadingEmptyMonths(points: TrafficPoint[]): TrafficPoint[] {
  const first = points.findIndex(
    (point) => point.visitors > 0 || point.pageviews > 0,
  );
  return first === -1 ? [] : points.slice(first);
}

/**
 * Everything the traffic page shows for one period: one settings read, then
 * every Plausible request in parallel. A section Plausible fails to answer
 * comes back empty instead of failing the page; `unavailable` marks the case
 * where none answered.
 */
export async function loadTrafficOverview(
  query: TrafficQuery,
): Promise<TrafficOverview> {
  const site = await loadStoreSite();
  if (!site) return { configured: false };

  const period = plausiblePeriod(query);
  const allTime = isAllTime(query);
  const breakdown = (property: string, metrics = "visitors") =>
    readLiveStats<{ results?: TrafficBreakdownRow[] }>(
      site,
      "breakdown",
      `${period}&property=${property}&metrics=${metrics}&limit=${BREAKDOWN_LIMIT}`,
    );

  const answers = await Promise.all([
    readLiveStats<{ results?: TrafficAggregate }>(
      site,
      "aggregate",
      `${period}&metrics=visitors,pageviews,bounce_rate,visit_duration,visits`,
    ),
    readLiveStats<{ results?: TrafficPoint[] }>(
      site,
      "timeseries",
      `${period}&metrics=visitors,pageviews${allTime ? "&interval=month" : ""}`,
    ),
    breakdown("event:page", "visitors,pageviews"),
    breakdown("visit:source"),
    breakdown("visit:country"),
    breakdown("visit:browser"),
    breakdown("visit:os"),
    breakdown("visit:device"),
    readLiveStats<unknown>(site, "realtime/visitors", ""),
  ]);
  const [
    aggregate,
    timeseries,
    pages,
    sources,
    countries,
    browsers,
    os,
    devices,
    realtime,
  ] = answers;

  return {
    configured: true,
    unavailable: answers.every((answer) => answer === null),
    aggregate: aggregate?.results ?? null,
    timeseries: allTime
      ? dropLeadingEmptyMonths(timeseries?.results ?? [])
      : (timeseries?.results ?? []),
    pages: pages?.results ?? [],
    sources: sources?.results ?? [],
    countries: countries?.results ?? [],
    browsers: browsers?.results ?? [],
    os: os?.results ?? [],
    devices: devices?.results ?? [],
    realtimeVisitors: typeof realtime === "number" ? realtime : null,
  };
}

/** Visitors on the site right now; null when unconfigured or unreachable. */
export async function loadRealtimeVisitors(): Promise<number | null> {
  const site = await loadStoreSite();
  if (!site) return null;
  const visitors = await readLiveStats<unknown>(site, "realtime/visitors", "");
  return typeof visitors === "number" ? visitors : null;
}
