import type { IDeliveryZone } from "@/models/settings.model";
import { distanceKm as haversineKm, latLngFromGeoPoint } from "@/lib/locations/vendor-geo";
import { estimateArrival } from "./tracking";

/**
 * Delivery zones (module spec §11): areas on the map, each with a branch, a
 * colour and a priority. A job falls in the zone that contains its pin; an
 * order with no pin falls back to the zones' state, city and postcode rules.
 * Pure functions of the settings and an address, so the same answer is given
 * at job creation, in the settings preview and in the tests.
 */

/** Whether a point lies inside a ring of [latitude, longitude] points (ray casting; the ring need not repeat its first point). */
export function pointInPolygon(lat: number, lng: number, polygon: ReadonlyArray<readonly [number, number]>): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [latI, lngI] = polygon[i];
    const [latJ, lngJ] = polygon[j];
    const crosses = lngI > lng !== lngJ > lng && lat < ((latJ - latI) * (lng - lngI)) / (lngJ - lngI) + latI;
    if (crosses) inside = !inside;
  }
  return inside;
}

const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** A postcode rule matches exactly (ignoring case and spaces), or by prefix when it ends in `*`. */
function postcodeMatches(rule: string, postcode: string): boolean {
  const wanted = normalize(rule).replace(/\s/g, "");
  const have = normalize(postcode).replace(/\s/g, "");
  if (!wanted || !have) return false;
  return wanted.endsWith("*") ? have.startsWith(wanted.slice(0, -1)) : wanted === have;
}

export interface ZoneAddress {
  state?: string | null;
  city?: string | null;
  postalCode?: string | null;
}

export function zoneMatchesAddress(zone: IDeliveryZone, address?: ZoneAddress | null): boolean {
  if (!address) return false;
  const state = normalize(address.state);
  const city = normalize(address.city);
  const postcode = address.postalCode ?? "";
  return (
    (Boolean(state) && (zone.states ?? []).some((rule) => normalize(rule) === state)) ||
    (Boolean(city) && (zone.cities ?? []).some((rule) => normalize(rule) === city)) ||
    (Boolean(postcode) && (zone.postcodes ?? []).some((rule) => postcodeMatches(rule, postcode)))
  );
}

/**
 * The zone a delivery falls in. With a pin, the highest-priority zone whose
 * area contains it; with no pin, or when no area contains it, the
 * highest-priority zone whose address rules match. Null when it is in none —
 * a store with no zones, or an address outside them all, has no zone limit to
 * apply.
 */
export function resolveZone(
  zones: readonly IDeliveryZone[] | undefined | null,
  where: { lat?: number | null; lng?: number | null; address?: ZoneAddress | null },
): IDeliveryZone | null {
  if (!zones?.length) return null;
  // Higher priority first; the order they were drawn in breaks a tie.
  const ranked = zones.map((zone, index) => ({ zone, index })).sort(
    (a, b) => (b.zone.priority ?? 0) - (a.zone.priority ?? 0) || a.index - b.index,
  );
  const { lat, lng } = where;
  if (typeof lat === "number" && typeof lng === "number") {
    const hit = ranked.find(({ zone }) => pointInPolygon(lat, lng, zone.polygon ?? []));
    if (hit) return hit.zone;
  }
  return ranked.find(({ zone }) => zoneMatchesAddress(zone, where.address))?.zone ?? null;
}

export interface CoverageBranch {
  id: string;
  name: string;
  /** GeoJSON point of the branch, as stored (`[longitude, latitude]`). */
  geo?: unknown;
}

export interface Coverage {
  serviceable: boolean;
  zoneName?: string;
  branchName?: string;
  etaMinutes?: number;
}

/**
 * Whether the store delivers to a point, and how soon (module spec §11; delivery
 * v2 plan §8.1). Serviceable when delivery is on and either the store has drawn
 * no zones (no limit) or the point falls in one. The branch is the zone's, else
 * the nearest with a location. The time is the straight line × the road factor
 * at the default pace, as a job's own estimate is.
 */
export function describeCoverage(params: {
  zones: readonly IDeliveryZone[] | undefined | null;
  enabled: boolean;
  lat: number;
  lng: number;
  roadFactor: number;
  branches: readonly CoverageBranch[];
  now?: Date;
}): Coverage {
  if (!params.enabled) return { serviceable: false };
  const zone = resolveZone(params.zones, { lat: params.lat, lng: params.lng });
  if (params.zones?.length && !zone) return { serviceable: false };

  const located = params.branches
    .map((branch) => ({ branch, at: latLngFromGeoPoint(branch.geo) }))
    .filter((entry): entry is { branch: CoverageBranch; at: { lat: number; lng: number } } => entry.at !== null);
  const here = { lat: params.lat, lng: params.lng };
  const linked = zone?.branchId ? params.branches.find((branch) => branch.id === String(zone.branchId)) : undefined;
  const nearest = [...located].sort((a, b) => haversineKm(a.at, here) - haversineKm(b.at, here))[0]?.branch;
  const branch = linked ?? nearest;
  const origin = branch ? located.find((entry) => entry.branch.id === branch.id)?.at : undefined;

  return {
    serviceable: true,
    ...(zone ? { zoneName: zone.name } : {}),
    ...(branch ? { branchName: branch.name } : {}),
    ...(origin
      ? { etaMinutes: estimateArrival({ from: origin, to: here, roadFactor: params.roadFactor, now: params.now ?? new Date() }).minutes }
      : {}),
  };
}
