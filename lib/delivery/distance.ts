import { geocodeAddress } from "@/lib/intl/geocoding";
import { distanceKm as haversineKm, isUsableLatLng, latLngFromGeoPoint } from "@/lib/locations/vendor-geo";
import { readPin } from "@/lib/maps/pin";
import type { MapsService } from "@/lib/maps/service";
import {
  DESTINATION_SOURCE,
  DISTANCE_SOURCE,
  type DestinationSource,
  type DistanceSource,
} from "@/models/delivery-job.model";

/**
 * A job's destination and its distance from the branch (module spec §7, "How
 * distance is measured", and §11).
 *
 * The destination is the customer's own pin when they dropped one at checkout;
 * otherwise the typed address, located by the store's map provider; otherwise
 * unresolved, and the plan's distance fallback pays.
 *
 * The distance is the road route from the branch to the destination when the
 * store's map provider has one (Google routes, or the store's own routing
 * server); otherwise the straight line × the store's road factor, which is
 * also what the spec guarantees when no routing service is set up. A route
 * that cannot be had never fails a job: the fallback is used.
 */
export interface ResolvedDestination {
  lat?: number;
  lng?: number;
  source: DestinationSource;
  addressText?: string;
  distanceKm?: number;
  distanceSource?: DistanceSource;
}

/** The part of the maps service the distance needs (a test passes a fake). */
export type DistanceMaps = Pick<MapsService, "provider" | "geocode" | "roadDistance">;

export interface MeasuredDistance {
  distanceKm: number;
  distanceSource: typeof DISTANCE_SOURCE.STRAIGHT_LINE | typeof DISTANCE_SOURCE.ROAD;
}

const roadFactorOf = (roadFactor: number) => (Number.isFinite(roadFactor) && roadFactor > 0 ? roadFactor : 1.3);

/**
 * The straight-line distance between a branch and a point, times the road
 * factor — the distance a job is priced on when no route is available. Null
 * when the branch has no usable location.
 */
export function straightLineDistance(params: {
  branchGeo: unknown;
  lat: number;
  lng: number;
  roadFactor: number;
}): { distanceKm: number; distanceSource: typeof DISTANCE_SOURCE.STRAIGHT_LINE } | null {
  const branch = latLngFromGeoPoint(params.branchGeo);
  if (!branch || !isUsableLatLng(params.lat, params.lng)) return null;
  return {
    distanceKm: Math.round(haversineKm(branch, { lat: params.lat, lng: params.lng }) * roadFactorOf(params.roadFactor) * 100) / 100,
    distanceSource: DISTANCE_SOURCE.STRAIGHT_LINE,
  };
}

/**
 * The distance from a branch to a point: the road route where the store's map
 * provider has one, the straight line × road factor where it does not. Null
 * when the branch has no usable location.
 */
export async function measureJobDistance(params: {
  branchGeo: unknown;
  lat: number;
  lng: number;
  roadFactor: number;
  maps?: Pick<MapsService, "roadDistance">;
}): Promise<MeasuredDistance | null> {
  const branch = latLngFromGeoPoint(params.branchGeo);
  if (!branch || !isUsableLatLng(params.lat, params.lng)) return null;
  if (!params.maps) return straightLineDistance(params);
  const measured = await params.maps.roadDistance(branch, { lat: params.lat, lng: params.lng }, roadFactorOf(params.roadFactor));
  return {
    distanceKm: measured.distanceKm,
    distanceSource: measured.source === "road" ? DISTANCE_SOURCE.ROAD : DISTANCE_SOURCE.STRAIGHT_LINE,
  };
}

export async function resolveJobDestination(params: {
  branchGeo?: unknown;
  pin?: { lat: number; lng: number } | null;
  address?: { street?: string; city?: string; state?: string; postalCode?: string; country?: string } | null;
  roadFactor: number;
  /** The store's map interface; without it the old way (Nominatim, straight line) is used. */
  maps?: DistanceMaps;
}): Promise<ResolvedDestination> {
  const addressText = [params.address?.street, params.address?.city, params.address?.state, params.address?.country]
    .filter(Boolean)
    .join(", ");

  let lat: number | undefined;
  let lng: number | undefined;
  let source: DestinationSource;

  const pin = readPin(params.pin);
  if (pin) {
    lat = pin.lat;
    lng = pin.lng;
    source = DESTINATION_SOURCE.PIN;
  } else {
    // Google finds an address by its own geocoder; OpenStreetMap by the
    // forgiving lookup that drops the part most likely to be the blocker.
    let located: { lat: number; lng: number } | null = null;
    if (params.address) {
      if (params.maps?.provider === "google") {
        const place = await params.maps.geocode(addressText).catch(() => null);
        located = place?.point ?? null;
      } else {
        located = await geocodeAddress(params.address).catch(() => null);
      }
    }
    if (located && isUsableLatLng(located.lat, located.lng)) {
      lat = located.lat;
      lng = located.lng;
      source = DESTINATION_SOURCE.GEOCODED;
    } else {
      source = DESTINATION_SOURCE.UNRESOLVED;
    }
  }

  if (lat === undefined || lng === undefined) {
    return { source, addressText: addressText || undefined };
  }
  const measured = await measureJobDistance({
    branchGeo: params.branchGeo,
    lat,
    lng,
    roadFactor: params.roadFactor,
    maps: params.maps,
  });
  return {
    lat,
    lng,
    source,
    addressText: addressText || undefined,
    ...(measured ? { distanceKm: measured.distanceKm, distanceSource: measured.distanceSource } : {}),
  };
}
