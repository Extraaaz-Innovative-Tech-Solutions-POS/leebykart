import { distanceKm as haversineKm } from "@/lib/locations/vendor-geo";
import { getSettings, type ISettings } from "@/models/settings.model";
import { resolveMapsConfig, type MapsConfig } from "./config";
import { LookupCache, sharedCache, sharedGate, type Gate } from "./cache";
import { createGoogleProvider } from "./google";
import { createOsmProvider } from "./osm";
import { isUsablePoint, type MapPoint, type MapsProvider, type Place, type RouteSummary, type SearchOptions } from "./types";

/**
 * The map interface the delivery module uses (module spec §15): address
 * search, the location of an address, the address at a point and road routes,
 * through whichever provider the store chose, with every call limited,
 * cached and allowed to fail. A failure is an empty answer, never an error —
 * a job still gets a distance (the straight line × road factor) and a
 * checkout still works without a suggestion.
 */
export interface RoadDistance {
  distanceKm: number;
  durationMinutes?: number;
  /** `road` from the provider's route; `straight_line` from the fallback. */
  source: "road" | "straight_line";
}

export interface MapsService {
  readonly provider: "osm" | "google";
  readonly config: MapsConfig;
  search(query: string, options?: SearchOptions): Promise<Place[]>;
  place(id: string, language?: string): Promise<Place | null>;
  reverse(point: MapPoint, language?: string): Promise<Place | null>;
  geocode(query: string, options?: SearchOptions): Promise<Place | null>;
  route(from: MapPoint, to: MapPoint): Promise<RouteSummary | null>;
  roadDistance(from: MapPoint, to: MapPoint, roadFactor: number): Promise<RoadDistance>;
}

const MIN_QUERY = 3;
const MAX_QUERY = 200;
const MINUTE = 60_000;

interface ServiceDeps {
  provider?: MapsProvider;
  searchCache?: LookupCache<Place[]>;
  placeCache?: LookupCache<Place | null>;
  routeCache?: LookupCache<RouteSummary | null>;
  gate?: Gate;
  now?: () => number;
}

/** About 11 metres: two requests for the same door share an answer. */
const grid = (value: number) => value.toFixed(4);
const pointKey = (point: MapPoint) => `${grid(point.lat)},${grid(point.lng)}`;

export function createMapsService(config: MapsConfig, deps: ServiceDeps = {}): MapsService {
  const provider =
    deps.provider ??
    (config.effectiveProvider === "google" && config.googleServerKey
      ? createGoogleProvider({ serverKey: config.googleServerKey, trafficAware: config.googleTrafficAware })
      : createOsmProvider({ routingUrl: config.routingUrl, routingKey: config.routingKey }));
  const searches = deps.searchCache ?? sharedCache<Place[]>("search", 10 * MINUTE, 500);
  const places = deps.placeCache ?? sharedCache<Place | null>("place", 24 * 60 * MINUTE, 1500);
  // With traffic in the time, an answer is only good for a minute; without, the road does not change.
  const traffic = provider.name === "google" && config.googleTrafficAware;
  const routes =
    deps.routeCache ??
    (traffic ? sharedCache<RouteSummary | null>("route-traffic", MINUTE, 2000) : sharedCache<RouteSummary | null>("route", 30 * MINUTE, 2000));
  const gate = deps.gate ?? sharedGate("lookups", 4);
  const now = deps.now ?? Date.now;
  const tag = `${provider.name}:${config.routingUrl ?? ""}`;

  /**
   * Cached, shared with a lookup already under way, and kept to a few at once.
   * An answer of "nothing" is kept for the places that never change (a point's
   * address) but not for a search or a route, which may work a minute later.
   */
  const lookup = <T>(cache: LookupCache<T | null>, key: string, load: () => Promise<T | null>, keepEmpty: boolean) =>
    cache
      .get(
        key,
        async () => {
          try {
            const value = await gate.run(load);
            return value === null && !keepEmpty ? undefined : value;
          } catch (error) {
            console.error("A map lookup failed", provider.name, error instanceof Error ? error.message : error);
            return undefined;
          }
        },
        now,
      )
      .then((value) => value ?? null);

  const search: MapsService["search"] = async (query, options = {}) => {
    const text = query.trim().slice(0, MAX_QUERY);
    if (text.length < MIN_QUERY) return [];
    const key = [
      "search",
      tag,
      options.language ?? "",
      options.countryCode ?? "",
      options.near ? `${options.near.lat.toFixed(2)},${options.near.lng.toFixed(2)}` : "",
      options.limit ?? "",
      text.toLowerCase(),
    ].join("|");
    return (
      (await searches.get(
        key,
        async () => {
          try {
            const found = await gate.run(() => provider.search(text, options));
            return found.length ? found : undefined;
          } catch (error) {
            console.error("A map search failed", provider.name, error instanceof Error ? error.message : error);
            return undefined;
          }
        },
        now,
      )) ?? []
    );
  };

  const route: MapsService["route"] = async (from, to) => {
    if (!isUsablePoint(from.lat, from.lng) || !isUsablePoint(to.lat, to.lng)) return null;
    return lookup(routes, `route|${tag}${traffic ? ":traffic" : ""}|${pointKey(from)}|${pointKey(to)}`, () => provider.route(from, to), false);
  };

  return {
    provider: provider.name,
    config,
    search,
    place: (id, language) =>
      id ? lookup(places, `place|${tag}|${language ?? ""}|${id}`, () => provider.place(id, language), false) : Promise.resolve(null),
    reverse: (point, language) =>
      isUsablePoint(point.lat, point.lng)
        ? lookup(places, `reverse|${tag}|${language ?? ""}|${pointKey(point)}`, () => provider.reverse(point, language), false)
        : Promise.resolve(null),
    geocode: (query, options = {}) => {
      const text = query.trim().slice(0, MAX_QUERY);
      return text.length < MIN_QUERY
        ? Promise.resolve(null)
        : lookup(places, `geocode|${tag}|${options.language ?? ""}|${options.countryCode ?? ""}|${text.toLowerCase()}`, () => provider.geocode(text, options), false);
    },
    route,
    async roadDistance(from, to, roadFactor) {
      const road = await route(from, to);
      if (road) return { distanceKm: road.distanceKm, durationMinutes: road.durationMinutes, source: "road" };
      const factor = Number.isFinite(roadFactor) && roadFactor > 0 ? roadFactor : 1.3;
      return {
        distanceKm: Math.round(haversineKm(from, to) * factor * 100) / 100,
        source: "straight_line",
      };
    },
  };
}

/** The maps service for the store's settings (read now, or the ones passed). */
export async function getMapsService(settings?: Pick<ISettings, "maps"> | null): Promise<MapsService> {
  const source = settings ?? (await getSettings());
  return createMapsService(resolveMapsConfig(source.maps));
}
