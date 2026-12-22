import { connectDB } from "@/lib/db";
import { sharedCache, sharedGate, type LookupCache } from "@/lib/maps/cache";
import { resolveMapsConfig, type MapsConfig } from "@/lib/maps/config";
import {
  googleDirections,
  osrmDirections,
  type Directions,
  type DirectionsStep,
  type LngLat,
} from "@/lib/maps/directions";
import { isUsablePoint, type MapPoint } from "@/lib/maps/types";
import { DELIVERY_JOB_STATUS, type IDeliveryJob } from "@/models/delivery-job.model";
import { InventoryLocation } from "@/models/inventory-location.model";
import { getSettings } from "@/models/settings.model";
import { isConsignmentCancelled } from "./cancellation";

/**
 * The way from the rider to their job's next stop (GET /jobs/{id}/route): the
 * line, the distance, the time and the turns, for the Rider app's own map.
 * Spoken navigation stays with the phone's maps app.
 *
 * The route comes from Google's Routes API when the store's maps are Google's
 * (Settings → Maps with both keys: the app then draws Google's tiles, which is
 * the only map Google lets its routes be shown on), else, or when Google
 * fails, from the store's OSRM server (`maps.osm.routingUrl`). Outside
 * production, a store with no OSRM server of its own uses the public OSRM demo
 * server, which is for trying the app out and nothing more: it has no service
 * guarantee and its usage policy allows only light use. The keys stay here.
 *
 * Answers are kept for three minutes per job, stop and spot (the rider's point
 * to three decimals, about a hundred metres), so a rider standing still, or
 * an app opening the map again, spends no quota. With traffic in the time
 * (Settings → Maps → Traffic-aware routes) the answer goes stale faster, so it
 * is kept for a minute at most, and under its own key. A failure is never kept.
 */
export type JobRouteStop = "pickup" | "customer" | "return";

export type JobRouteReason = "ROUTE_UNAVAILABLE" | "NO_DESTINATION" | "JOB_CHANGED";

export class JobRouteError extends Error {
  constructor(
    readonly reason: JobRouteReason,
    message: string,
    readonly stop?: JobRouteStop,
  ) {
    super(message);
    this.name = "JobRouteError";
  }
}

export interface JobRoute {
  stop: JobRouteStop;
  to: LngLat;
  distanceMeters: number;
  durationSeconds: number;
  traffic: "live" | "none";
  durationWithoutTrafficSeconds?: number;
  path: LngLat[];
  steps: DirectionsStep[];
  attribution: string;
}

/** The public OSRM server: a development default only (see the top of this file). */
export const OSRM_DEMO_URL = "https://router.project-osrm.org";

const TTL_MS = 3 * 60_000;
/** How long an answer is kept when traffic was asked for: it changes by the minute. */
export const TRAFFIC_TTL_MS = 60_000;

/** The answers kept, shared by every copy of this module in the process. */
export const jobRouteCache = () => sharedCache<Directions>("job-route", TTL_MS, 500);

/**
 * The stop the store sees next: the branch before pickup, the customer once
 * the rider has the parcel, the branch again when it goes back (the same rule
 * that offers `return`, lib/delivery/job-actions.ts). Null for a job that is no
 * longer open.
 */
export function nextStop(
  job: Pick<IDeliveryJob, "status" | "attempts" | "attemptLimit">,
  orderCancelled: boolean,
): JobRouteStop | null {
  if (job.status === DELIVERY_JOB_STATUS.ASSIGNED) return "pickup";
  if (job.status !== DELIVERY_JOB_STATUS.PICKED_UP && job.status !== DELIVERY_JOB_STATUS.FAILED_ATTEMPT) return null;
  const attemptsLeft = (job.attempts || []).length < job.attemptLimit;
  return orderCancelled || (job.status === DELIVERY_JOB_STATUS.FAILED_ATTEMPT && !attemptsLeft) ? "return" : "customer";
}

/** The OSRM server routes go to: the store's own, else the demo server outside production. */
export function osrmServer(
  config: Pick<MapsConfig, "routingUrl" | "routingKey">,
  env: Record<string, string | undefined> = process.env,
): { baseUrl: string; key?: string } | undefined {
  if (config.routingUrl) return { baseUrl: config.routingUrl, ...(config.routingKey ? { key: config.routingKey } : {}) };
  return env.NODE_ENV === "production" ? undefined : { baseUrl: OSRM_DEMO_URL };
}

type Attempt = { name: "google" | "osrm"; run: () => Promise<Directions | null> };

export interface JobRouteDeps {
  google?: typeof googleDirections;
  osrm?: typeof osrmDirections;
  env?: Record<string, string | undefined>;
  cache?: LookupCache<Directions>;
  now?: () => number;
}

async function stopPoint(job: IDeliveryJob, stop: JobRouteStop): Promise<MapPoint | undefined> {
  if (stop === "customer") {
    const { lat, lng } = job.destination ?? {};
    return isUsablePoint(lat, lng) ? { lat: lat as number, lng: lng as number } : undefined;
  }
  if (!job.branchId) return undefined;
  // `InventoryLocation.geo` is GeoJSON, longitude first.
  const branch = await InventoryLocation.findById(job.branchId)
    .select("geo")
    .lean<{ geo?: { coordinates?: number[] } } | null>();
  const [lng, lat] = branch?.geo?.coordinates ?? [];
  return isUsablePoint(lat, lng) ? { lat: lat as number, lng: lng as number } : undefined;
}

const NO_POINT: Record<JobRouteStop, string> = {
  pickup: "The branch has no map point yet, so there is no route to it.",
  customer: "The customer has no pin and the map did not find their address, so there is no route to them.",
  return: "The branch has no map point yet, so there is no route back to it.",
};

/** The route from `from` to the job's next stop. Throws `JobRouteError` with the reason the app is told. */
export async function routeForJob(
  params: { job: IDeliveryJob; from: MapPoint; language?: string },
  deps: JobRouteDeps = {},
): Promise<JobRoute> {
  const { job, from } = params;
  await connectDB();
  const stop = nextStop(job, await isConsignmentCancelled(job));
  if (!stop) throw new JobRouteError("JOB_CHANGED", "This job is no longer open.");
  const to = await stopPoint(job, stop);
  if (!to) throw new JobRouteError("NO_DESTINATION", NO_POINT[stop], stop);

  const config = resolveMapsConfig((await getSettings()).maps);
  const attempts: Attempt[] = [];
  if (config.effectiveProvider === "google" && config.googleServerKey) {
    const serverKey = config.googleServerKey;
    const trafficAware = config.googleTrafficAware;
    attempts.push({
      name: "google",
      run: () => (deps.google ?? googleDirections)(from, to, { serverKey, language: params.language, ...(trafficAware ? { trafficAware } : {}) }),
    });
  }
  const osrm = osrmServer(config, deps.env);
  if (osrm) attempts.push({ name: "osrm", run: () => (deps.osrm ?? osrmDirections)(from, to, osrm) });
  if (!attempts.length) {
    throw new JobRouteError("ROUTE_UNAVAILABLE", "The store has no routing service set up (Settings → Maps).");
  }

  // Traffic was asked for when Google is tried and the store chose it: a fallback answer then is short-lived too, so Google is tried again soon.
  const trafficAsked = config.googleTrafficAware && attempts.some((attempt) => attempt.name === "google");
  const cache = deps.cache ?? jobRouteCache();
  const gate = sharedGate("lookups", 4);
  const key = [
    String(job._id),
    stop,
    `${to.lat.toFixed(5)},${to.lng.toFixed(5)}`,
    `${from.lat.toFixed(3)},${from.lng.toFixed(3)}`,
    params.language ?? "",
    attempts.map((attempt) => attempt.name).join("+") + (trafficAsked ? "+traffic" : ""),
    osrm?.baseUrl ?? "",
  ].join("|");

  const directions = await cache.get(
    key,
    async () => {
      for (const attempt of attempts) {
        try {
          const found = await gate.run(attempt.run);
          if (found) return found;
        } catch (error) {
          console.error("A job route failed", attempt.name, error instanceof Error ? error.message : error);
        }
      }
      return undefined;
    },
    deps.now,
    () => (trafficAsked ? TRAFFIC_TTL_MS : TTL_MS),
  );
  if (!directions) throw new JobRouteError("ROUTE_UNAVAILABLE", "No route could be found right now. Please try again.");

  return {
    stop,
    to: [to.lng, to.lat],
    distanceMeters: directions.distanceMeters,
    durationSeconds: directions.durationSeconds,
    traffic: directions.traffic,
    ...(directions.durationWithoutTrafficSeconds !== undefined
      ? { durationWithoutTrafficSeconds: directions.durationWithoutTrafficSeconds }
      : {}),
    path: directions.path,
    steps: directions.steps,
    attribution: directions.attribution,
  };
}
