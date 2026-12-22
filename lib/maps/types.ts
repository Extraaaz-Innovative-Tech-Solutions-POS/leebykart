/**
 * The map interface every part of the delivery module talks to (module spec
 * §11, §15): address search, the location of an address, road routes. Two
 * providers implement it — OpenStreetMap (the default, free, no account) and
 * Google Maps (the store's own keys) — and the store's choice in Settings →
 * Maps is the only place that choice is made. Callers never ask which.
 */
export interface MapPoint {
  lat: number;
  lng: number;
}

/** A place an address search found, or a point named. */
export interface Place {
  /** The provider's own id; `place()` turns one that came without a point into a point. */
  id: string;
  /** The line to show: the address as the provider writes it. */
  label: string;
  point?: MapPoint;
  street?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  /** ISO-2 country code, when the provider says. */
  country?: string;
}

export interface RouteSummary {
  distanceKm: number;
  durationMinutes: number;
}

export interface SearchOptions {
  /** At most this many places; the provider's own cap applies too. */
  limit?: number;
  /** The language to answer in (a locale such as `en` or `bn`). */
  language?: string;
  /** Prefer places in this country (ISO-2). */
  countryCode?: string;
  /** Prefer places near this point (the shopper's, or the branch's). */
  near?: MapPoint;
}

export interface MapsProvider {
  readonly name: "osm" | "google";
  search(query: string, options: SearchOptions): Promise<Place[]>;
  /** The point behind a search result that came without one (Google's autocomplete). */
  place(id: string, language?: string): Promise<Place | null>;
  /** The address at a point. */
  reverse(point: MapPoint, language?: string): Promise<Place | null>;
  /** The point an address text is at. */
  geocode(query: string, options?: SearchOptions): Promise<Place | null>;
  /** The road distance and time between two points, or null when the provider has no route. */
  route(from: MapPoint, to: MapPoint): Promise<RouteSummary | null>;
}

export const isUsablePoint = (lat: unknown, lng: unknown): boolean =>
  typeof lat === "number" &&
  typeof lng === "number" &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180 &&
  // 0,0 is in the Atlantic: what a failed parse produces, not a door.
  !(lat === 0 && lng === 0);

/** A point or nothing: coordinates from the outside are checked before they are believed. */
export function toPoint(value: unknown): MapPoint | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { lat, lng } = value as { lat?: unknown; lng?: unknown };
  return isUsablePoint(lat, lng) ? { lat: lat as number, lng: lng as number } : undefined;
}
