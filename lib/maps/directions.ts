import { isUsablePoint, type MapPoint } from "./types";
import { safeGetJson, type JsonTransport } from "./safe-json";

/**
 * A route with its turns, for a rider's map (GET /jobs/{id}/route): the line to
 * draw and the maneuvers along it, from Google's Routes API or an OSRM server.
 * Both answers are put in one shape here, so the caller never asks which:
 * points `[lng, lat]` (GeoJSON order), the line decoded and simplified to a few
 * hundred points, and each maneuver one word of a closed list.
 *
 * A provider that cannot answer throws, with what it said, for the log; one
 * that finds no road between the points answers null.
 */
export type LngLat = [number, number];

export type Maneuver =
  | "depart"
  | "arrive"
  | "turn_left"
  | "turn_right"
  | "slight_left"
  | "slight_right"
  | "sharp_left"
  | "sharp_right"
  | "uturn"
  | "straight"
  | "roundabout"
  | "merge"
  | "fork_left"
  | "fork_right"
  | "ramp_left"
  | "ramp_right"
  | "other";

export interface DirectionsStep {
  maneuver: Maneuver;
  instruction?: string;
  roadName?: string;
  exit?: number;
  distanceMeters: number;
  durationSeconds: number;
  at: LngLat;
}

export interface Directions {
  provider: "google" | "osrm";
  distanceMeters: number;
  /** With current traffic when `traffic` is "live", else without. */
  durationSeconds: number;
  /** "live": `durationSeconds` includes current traffic. OSRM's answers are always "none". */
  traffic: "live" | "none";
  /** The time without traffic, when Google gives it next to the live one. */
  durationWithoutTrafficSeconds?: number;
  path: LngLat[];
  steps: DirectionsStep[];
  attribution: string;
}

export const GOOGLE_ATTRIBUTION = "Google";
export const OSRM_ATTRIBUTION = "© OpenStreetMap contributors";

/** The most points `path` carries: enough to follow every street, small enough for a phone. */
export const MAX_PATH_POINTS = 300;

const ROUTES = "https://routes.googleapis.com/directions/v2:computeRoutes";
const TIMEOUT_MS = 8000;
const MAX_OSRM_BYTES = 2 * 1024 * 1024;

const clean = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
/** About a metre: more is noise on a phone's map. */
const round5 = (value: number) => Math.round(value * 1e5) / 1e5;
const lngLat = (lng: number, lat: number): LngLat => [round5(lng), round5(lat)];
const whole = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0);

/** An encoded polyline (Google's algorithm, which OSRM uses too), as `[lng, lat]` points. */
export function decodePolyline(encoded: string, precision = 5): LngLat[] {
  const factor = 10 ** precision;
  const points: LngLat[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number | undefined => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length) return undefined;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    const dLat = next();
    const dLng = next();
    if (dLat === undefined || dLng === undefined) break;
    lat += dLat;
    lng += dLng;
    points.push([lng / factor, lat / factor]);
  }
  return points;
}

/** How far `point` is from the segment a–b, in metres (flat earth: a route is short). */
function offsetMeters(point: LngLat, a: LngLat, b: LngLat, cosLat: number): number {
  const x = (p: LngLat) => p[0] * 111_320 * cosLat;
  const y = (p: LngLat) => p[1] * 110_540;
  const [px, py, ax, ay, bx, by] = [x(point), y(point), x(a), y(a), x(b), y(b)];
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Douglas–Peucker at one tolerance, without recursion (a long route has thousands of points). */
function douglasPeucker(points: LngLat[], toleranceMeters: number, cosLat: number): LngLat[] {
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let farthest = -1;
    let distance = toleranceMeters;
    for (let i = first + 1; i < last; i++) {
      const d = offsetMeters(points[i], points[first], points[last], cosLat);
      if (d > distance) {
        distance = d;
        farthest = i;
      }
    }
    if (farthest !== -1) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * The line with no more than `maxPoints` points: the corners that matter kept,
 * the straight runs thinned, starting at two metres and loosening until it fits.
 */
export function simplifyPath(points: LngLat[], maxPoints = MAX_PATH_POINTS): LngLat[] {
  const rounded = points.map(([lng, lat]) => lngLat(lng, lat));
  const distinct = rounded.filter((p, i) => i === 0 || p[0] !== rounded[i - 1][0] || p[1] !== rounded[i - 1][1]);
  if (distinct.length <= 2) return distinct;
  const cosLat = Math.cos((distinct[0][1] * Math.PI) / 180);
  let tolerance = 2;
  let simplified = douglasPeucker(distinct, tolerance, cosLat);
  while (simplified.length > maxPoints && tolerance < 100_000) {
    tolerance *= 2;
    simplified = douglasPeucker(distinct, tolerance, cosLat);
  }
  return simplified;
}

// ---- Google

const GOOGLE_MANEUVERS: Record<string, Maneuver> = {
  DEPART: "depart",
  TURN_LEFT: "turn_left",
  TURN_RIGHT: "turn_right",
  TURN_SLIGHT_LEFT: "slight_left",
  TURN_SLIGHT_RIGHT: "slight_right",
  TURN_SHARP_LEFT: "sharp_left",
  TURN_SHARP_RIGHT: "sharp_right",
  UTURN_LEFT: "uturn",
  UTURN_RIGHT: "uturn",
  STRAIGHT: "straight",
  NAME_CHANGE: "straight",
  ROUNDABOUT_LEFT: "roundabout",
  ROUNDABOUT_RIGHT: "roundabout",
  MERGE: "merge",
  FORK_LEFT: "fork_left",
  FORK_RIGHT: "fork_right",
  RAMP_LEFT: "ramp_left",
  RAMP_RIGHT: "ramp_right",
};

/** "123s" → 123. */
const seconds = (duration: unknown) => whole(Number.parseFloat(typeof duration === "string" ? duration : ""));

interface GoogleStep {
  distanceMeters?: number;
  staticDuration?: string;
  startLocation?: { latLng?: { latitude?: number; longitude?: number } };
  navigationInstruction?: { maneuver?: string; instructions?: string };
}

interface GoogleRoutesBody {
  routes?: Array<{
    distanceMeters?: number;
    duration?: string;
    staticDuration?: string;
    polyline?: { encodedPolyline?: string };
    legs?: Array<{ steps?: GoogleStep[] }>;
  }>;
}

/**
 * Google's answer in the module's shape, or null when it has no route.
 * `trafficAware` says the route was asked with TRAFFIC_AWARE, so its
 * `duration` includes traffic and `staticDuration` is the time without.
 * Exported for the tests.
 */
export function readGoogleRoute(body: unknown, trafficAware = false): Directions | null {
  const route = (body as GoogleRoutesBody | null)?.routes?.[0];
  const encoded = route?.polyline?.encodedPolyline;
  if (!route || !encoded) return null;
  const line = decodePolyline(encoded);
  if (line.length < 2) return null;
  const steps: DirectionsStep[] = [];
  for (const [index, step] of (route.legs?.[0]?.steps ?? []).entries()) {
    const lat = step.startLocation?.latLng?.latitude;
    const lng = step.startLocation?.latLng?.longitude;
    if (!isUsablePoint(lat, lng)) continue;
    const named = GOOGLE_MANEUVERS[step.navigationInstruction?.maneuver ?? ""];
    const instruction = clean(step.navigationInstruction?.instructions);
    steps.push({
      // Google leaves the first step's maneuver out when there is no turn to make yet.
      maneuver: named ?? (index === 0 ? "depart" : "other"),
      ...(instruction ? { instruction } : {}),
      distanceMeters: whole(step.distanceMeters),
      durationSeconds: seconds(step.staticDuration),
      at: lngLat(lng as number, lat as number),
    });
  }
  // Google's steps end where the last stretch ends; the arrival is the line's end.
  const end = line[line.length - 1];
  steps.push({ maneuver: "arrive", distanceMeters: 0, durationSeconds: 0, at: lngLat(end[0], end[1]) });
  return {
    provider: "google",
    distanceMeters: whole(route.distanceMeters),
    durationSeconds: seconds(route.duration),
    traffic: trafficAware ? "live" : "none",
    ...(trafficAware && typeof route.staticDuration === "string" ? { durationWithoutTrafficSeconds: seconds(route.staticDuration) } : {}),
    path: simplifyPath(line),
    steps,
    attribution: GOOGLE_ATTRIBUTION,
  };
}

export interface GoogleDirectionsOptions {
  serverKey: string;
  /** The language of `instruction` (`en`, `bn`). */
  language?: string;
  /** Ask for the time with current traffic (TRAFFIC_AWARE): Google bills it at a higher rate. */
  trafficAware?: boolean;
}

/** A driving route from Google's Routes API, with the store's server key (sent in a header, kept out of logs). */
export async function googleDirections(
  from: MapPoint,
  to: MapPoint,
  options: GoogleDirectionsOptions,
  deps: { fetch?: typeof fetch } = {},
): Promise<Directions | null> {
  const send = deps.fetch ?? fetch;
  const waypoint = (p: MapPoint) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
  const response = await send(ROUTES, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": options.serverKey,
      "X-Goog-FieldMask": [
        "routes.distanceMeters",
        "routes.duration",
        ...(options.trafficAware ? ["routes.staticDuration"] : []),
        "routes.polyline.encodedPolyline",
        "routes.legs.steps.distanceMeters",
        "routes.legs.steps.staticDuration",
        "routes.legs.steps.startLocation",
        "routes.legs.steps.navigationInstruction",
      ].join(","),
    },
    body: JSON.stringify({
      origin: waypoint(from),
      destination: waypoint(to),
      travelMode: "DRIVE",
      routingPreference: options.trafficAware ? "TRAFFIC_AWARE" : "TRAFFIC_UNAWARE",
      polylineEncoding: "ENCODED_POLYLINE",
      units: "METRIC",
      ...(options.language ? { languageCode: options.language } : {}),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) {
    // 403 is a key that does not allow the Routes API: what the store must fix at Google.
    throw new Error(`Google Routes answered ${response.status}.`);
  }
  return readGoogleRoute(await response.json(), options.trafficAware);
}

// ---- OSRM

const OSRM_TURNS: Record<string, Maneuver> = {
  uturn: "uturn",
  "sharp right": "sharp_right",
  right: "turn_right",
  "slight right": "slight_right",
  straight: "straight",
  "slight left": "slight_left",
  left: "turn_left",
  "sharp left": "sharp_left",
};

const sideOf = (modifier: string | undefined) =>
  modifier?.includes("left") ? "left" : modifier?.includes("right") ? "right" : undefined;

/** OSRM's maneuver type and modifier (https://project-osrm.org/docs/v5.24.0/api/#stepmaneuver-object) as one word. */
export function osrmManeuver(type: string | undefined, modifier: string | undefined): Maneuver {
  switch (type) {
    case "depart":
      return "depart";
    case "arrive":
      return "arrive";
    case "merge":
      return "merge";
    case "roundabout":
    case "rotary":
    case "roundabout turn":
    case "exit roundabout":
    case "exit rotary":
      return "roundabout";
    case "on ramp":
    case "off ramp": {
      const side = sideOf(modifier);
      return side ? (`ramp_${side}` as Maneuver) : "other";
    }
    case "fork": {
      const side = sideOf(modifier);
      return side ? (`fork_${side}` as Maneuver) : "other";
    }
    case "turn":
    case "end of road":
    case "continue":
    case "new name":
    case "notification":
      return OSRM_TURNS[modifier ?? ""] ?? (type === "continue" || type === "new name" ? "straight" : "other");
    default:
      return "other";
  }
}

interface OsrmStep {
  distance?: number;
  duration?: number;
  name?: string;
  ref?: string;
  maneuver?: { type?: string; modifier?: string; location?: number[]; exit?: number };
}

interface OsrmBody {
  code?: string;
  routes?: Array<{ distance?: number; duration?: number; geometry?: string; legs?: Array<{ steps?: OsrmStep[] }> }>;
}

/** OSRM's answer in the module's shape, or null when it has no route. Exported for the tests. */
export function readOsrmRoute(body: unknown): Directions | null {
  const answer = body as OsrmBody | null;
  if (answer?.code !== undefined && answer.code !== "Ok") return null;
  const route = answer?.routes?.[0];
  if (!route || typeof route.geometry !== "string") return null;
  const line = decodePolyline(route.geometry);
  if (line.length < 2) return null;
  const steps: DirectionsStep[] = [];
  for (const step of route.legs?.flatMap((leg) => leg.steps ?? []) ?? []) {
    const [lng, lat] = step.maneuver?.location ?? [];
    if (!isUsablePoint(lat, lng)) continue;
    const maneuver = osrmManeuver(step.maneuver?.type, step.maneuver?.modifier);
    const roadName = clean(step.name) ?? clean(step.ref);
    const exit = step.maneuver?.exit;
    steps.push({
      maneuver,
      ...(roadName ? { roadName } : {}),
      ...(maneuver === "roundabout" && Number.isInteger(exit) && (exit as number) > 0 ? { exit } : {}),
      distanceMeters: whole(step.distance),
      durationSeconds: whole(step.duration),
      at: lngLat(lng as number, lat as number),
    });
  }
  return {
    provider: "osrm",
    distanceMeters: whole(route.distance),
    durationSeconds: whole(route.duration),
    traffic: "none",
    path: simplifyPath(line),
    steps,
    attribution: OSRM_ATTRIBUTION,
  };
}

export interface OsrmDirectionsOptions {
  /** The server, `https://router.example`, without a trailing slash or a query. */
  baseUrl: string;
  /** Sent as a bearer token, for a service that asks for one. */
  key?: string;
}

/** A driving route from an OSRM server, over the transport that keeps the store's network out of reach. */
export async function osrmDirections(
  from: MapPoint,
  to: MapPoint,
  options: OsrmDirectionsOptions,
  deps: { getJson?: JsonTransport } = {},
): Promise<Directions | null> {
  const getJson = deps.getJson ?? safeGetJson;
  const url = new URL(
    `${options.baseUrl.replace(/\/+$/, "")}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}` +
      "?overview=full&geometries=polyline&steps=true&alternatives=false",
  );
  const body = await getJson(url, {
    timeoutMs: TIMEOUT_MS,
    maxBytes: MAX_OSRM_BYTES,
    ...(options.key ? { headers: { authorization: `Bearer ${options.key}` } } : {}),
  });
  return readOsrmRoute(body);
}
