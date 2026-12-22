import { USER_AGENT, takeRequestSlot } from "@/lib/intl/geocoding";
import { isUsablePoint, type MapPoint, type MapsProvider, type Place, type RouteSummary, type SearchOptions } from "./types";
import { safeGetJson, type JsonTransport } from "./safe-json";

/**
 * OpenStreetMap (module spec §11): Nominatim for address search, the location
 * of an address and the address at a point; a routing service for road
 * distance. No account and no key. Nominatim's usage policy asks for at most
 * one request a second from one client — the gate lib/intl/geocoding.ts keeps
 * for the vendors' and shoppers' lookups, shared here — and says a search must
 * be something a person asked for, not a lookup per keystroke: the checkout
 * searches when the shopper submits.
 *
 * Road distance comes from the store's own routing server (OSRM-compatible:
 * `GET {url}/route/v1/driving/{lng},{lat};{lng},{lat}`), with the key the
 * service asks for sent as a bearer token. Without one the module falls back
 * to the straight line × road factor.
 */
const NOMINATIM = "https://nominatim.openstreetmap.org";
const TIMEOUT_MS = 5000;
const MAX_ROUTE_BYTES = 256 * 1024;

export interface OsmOptions {
  /** The store's routing service, `https://router.example`; none means no road routes. */
  routingUrl?: string;
  routingKey?: string;
}

export interface OsmDeps {
  /** One GET to Nominatim, answering JSON, or null when it did not. */
  fetchJson?: (url: string) => Promise<unknown>;
  /** One GET to the store's routing server. */
  getJson?: JsonTransport;
  /** Waits for this request's turn under Nominatim's one-a-second policy. */
  slot?: () => Promise<void>;
}

interface NominatimAddress {
  house_number?: string;
  road?: string;
  pedestrian?: string;
  footway?: string;
  neighbourhood?: string;
  suburb?: string;
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  county?: string;
  state?: string;
  postcode?: string;
  country_code?: string;
}

interface NominatimItem {
  place_id?: number | string;
  osm_type?: string;
  osm_id?: number | string;
  lat?: string;
  lon?: string;
  display_name?: string;
  address?: NominatimAddress;
}

const clean = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

function placeOf(item: NominatimItem): Place | null {
  const lat = Number.parseFloat(item.lat ?? "");
  const lng = Number.parseFloat(item.lon ?? "");
  if (!isUsablePoint(lat, lng) || !clean(item.display_name)) return null;
  const a = item.address ?? {};
  const street = [clean(a.house_number), clean(a.road) ?? clean(a.pedestrian) ?? clean(a.footway)].filter(Boolean).join(" ");
  const id = item.osm_type && item.osm_id !== undefined ? `osm:${item.osm_type[0]}${item.osm_id}` : `osm:${item.place_id ?? `${lat},${lng}`}`;
  return {
    id,
    label: item.display_name as string,
    point: { lat, lng },
    ...(street ? { street } : {}),
    ...(clean(a.city) ?? clean(a.town) ?? clean(a.village) ?? clean(a.municipality) ?? clean(a.suburb) ?? clean(a.county)
      ? { city: clean(a.city) ?? clean(a.town) ?? clean(a.village) ?? clean(a.municipality) ?? clean(a.suburb) ?? clean(a.county) }
      : {}),
    ...(clean(a.state) ? { state: clean(a.state) } : {}),
    ...(clean(a.postcode) ? { postalCode: clean(a.postcode) } : {}),
    ...(clean(a.country_code) ? { country: (a.country_code as string).toUpperCase() } : {}),
  };
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) return null;
  return response.json();
}

export function createOsmProvider(options: OsmOptions = {}, deps: OsmDeps = {}): MapsProvider {
  const fetchJson = deps.fetchJson ?? defaultFetchJson;
  const slot = deps.slot ?? takeRequestSlot;
  const getJson = deps.getJson ?? safeGetJson;

  /** One rate-limited Nominatim call. Never throws; null means no answer. */
  const nominatim = async (path: string, params: Record<string, string | undefined>): Promise<unknown> => {
    const query = new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1])));
    await slot();
    try {
      return await fetchJson(`${NOMINATIM}${path}?${query}`);
    } catch {
      return null;
    }
  };

  const search = async (text: string, o: SearchOptions): Promise<Place[]> => {
    const near = o.near && isUsablePoint(o.near.lat, o.near.lng) ? o.near : undefined;
    // A box of about a degree around the point: the results nearest it come first, but none are cut off.
    const viewbox = near ? `${near.lng - 0.5},${near.lat + 0.5},${near.lng + 0.5},${near.lat - 0.5}` : undefined;
    const body = await nominatim("/search", {
      q: text,
      format: "jsonv2",
      addressdetails: "1",
      limit: String(Math.min(Math.max(o.limit ?? 5, 1), 10)),
      "accept-language": o.language,
      countrycodes: o.countryCode?.toLowerCase(),
      viewbox,
    });
    return (Array.isArray(body) ? (body as NominatimItem[]) : []).map(placeOf).filter((place): place is Place => place !== null);
  };

  return {
    name: "osm",
    search,
    // Nominatim's results always come with their point.
    place: async () => null,
    async reverse(point: MapPoint, language?: string) {
      if (!isUsablePoint(point.lat, point.lng)) return null;
      const body = (await nominatim("/reverse", {
        lat: String(point.lat),
        lon: String(point.lng),
        format: "jsonv2",
        addressdetails: "1",
        zoom: "18",
        "accept-language": language,
      })) as NominatimItem | null;
      if (!body || typeof body !== "object") return null;
      const place = placeOf({ ...body, lat: body.lat ?? String(point.lat), lon: body.lon ?? String(point.lng) });
      // The pin stays where the shopper put it; only the words come from the lookup.
      return place ? { ...place, point } : null;
    },
    async geocode(query: string, o: SearchOptions = {}) {
      return (await search(query, { ...o, limit: 1 }))[0] ?? null;
    },
    async route(from: MapPoint, to: MapPoint): Promise<RouteSummary | null> {
      if (!options.routingUrl || !isUsablePoint(from.lat, from.lng) || !isUsablePoint(to.lat, to.lng)) return null;
      try {
        const url = new URL(
          `${options.routingUrl.replace(/\/+$/, "")}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=false&alternatives=false`,
        );
        const body = (await getJson(url, {
          timeoutMs: TIMEOUT_MS,
          maxBytes: MAX_ROUTE_BYTES,
          ...(options.routingKey ? { headers: { authorization: `Bearer ${options.routingKey}` } } : {}),
        })) as { code?: string; routes?: Array<{ distance?: number; duration?: number }> };
        const route = body?.code === "Ok" || body?.code === undefined ? body?.routes?.[0] : undefined;
        if (!route || typeof route.distance !== "number" || !Number.isFinite(route.distance)) return null;
        return {
          distanceKm: Math.round((route.distance / 1000) * 100) / 100,
          durationMinutes: Math.max(1, Math.round((route.duration ?? 0) / 60)),
        };
      } catch {
        return null;
      }
    },
  };
}
