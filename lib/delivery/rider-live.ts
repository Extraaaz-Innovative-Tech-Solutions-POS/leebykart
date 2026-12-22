import { ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { distanceKm as haversineKm, latLngFromGeoPoint } from "@/lib/locations/vendor-geo";
import { publicMapsConfig, resolveMapsConfig, type PublicMapsConfig } from "@/lib/maps/config";
import { readPin } from "@/lib/maps/pin";
import type { MapPoint } from "@/lib/maps/types";
import { DeliveryJob, OPEN_DELIVERY_JOB_STATUSES, type IDeliveryJob } from "@/models/delivery-job.model";
import { InventoryLocation } from "@/models/inventory-location.model";
import { RiderPresence, type IRiderPresence } from "@/models/rider-presence.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { RiderTrack, type IRiderTrack } from "@/models/rider-track.model";
import { getSettings } from "@/models/settings.model";
import { isConsignmentCancelled } from "./cancellation";
import { JobRouteError, nextStop, routeForJob, type JobRoute, type JobRouteStop } from "./job-route";
import { STALE_AFTER_MS, estimateArrival, trackingRuleOf, type TrackingRule } from "./tracking";

/**
 * The admin's live view of one rider (delivery v2 plan §5.4): where they are,
 * the open jobs with their next stops in order, the active route from the
 * rider to the first stop, and the arrival estimates. The route is the Rider
 * API's own `routeForJob`, so it shares its cache. Idle positions are not
 * stored, so the trail holds only what was recorded while carrying.
 */
export interface RiderLivePosition {
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  accuracy?: number;
  at: Date;
  /** Fresh enough to be where the rider is now. */
  live: boolean;
  /** Taken from the last recorded trail point: the rider is off duty or sends nothing. */
  lastKnown: boolean;
}

export interface RiderLiveStop {
  jobId: string;
  orderNumber?: string;
  status: string;
  /** 1-based, the order the rider is expected to visit them. */
  sequence: number;
  stop: JobRouteStop;
  point?: { lat: number; lng: number };
  /** Minutes from now: the route's time for the first stop, a straight-line estimate after it. */
  etaMinutes?: number;
  etaAt?: Date;
  estimated: boolean;
}

export interface RiderLiveView {
  riderId: string;
  maps: PublicMapsConfig;
  tracking: TrackingRule;
  onDuty: boolean;
  position?: RiderLivePosition;
  stops: RiderLiveStop[];
  route?: {
    jobId: string;
    stop: JobRouteStop;
    path: Array<[number, number]>;
    distanceMeters: number;
    durationSeconds: number;
  };
  /** Why there is no route to draw, when there are stops but none. */
  routeNote?: string;
  generatedAt: Date;
}

export async function readRiderLive(riderId: string, now: Date = new Date()): Promise<RiderLiveView> {
  await connectDB();
  const settings = await getSettings();
  const mapsConfig = resolveMapsConfig(settings.maps);
  const tracking = trackingRuleOf(settings);
  const [profile, presence, lastTrack, jobs] = await Promise.all([
    RiderProfile.findOne({ userId: riderId })
      .select("onDuty vehicleType")
      .lean<{ onDuty?: boolean; vehicleType?: string } | null>(),
    tracking === "off" ? null : RiderPresence.findOne({ riderId }).lean<IRiderPresence | null>(),
    tracking === "off"
      ? null
      : RiderTrack.findOne({ riderId })
          .sort({ lastAt: -1 })
          .select("last lastAt")
          .lean<Pick<IRiderTrack, "last" | "lastAt"> | null>(),
    DeliveryJob.find({ riderId, status: { $in: OPEN_DELIVERY_JOB_STATUSES } })
      .sort({ createdAt: 1 })
      .limit(20)
      .lean<IDeliveryJob[]>(),
  ]);

  let position: RiderLivePosition | undefined;
  if (presence) {
    position = {
      lat: presence.lat,
      lng: presence.lng,
      ...(presence.heading !== undefined ? { heading: presence.heading } : {}),
      ...(presence.speed !== undefined ? { speed: presence.speed } : {}),
      ...(presence.accuracy !== undefined ? { accuracy: presence.accuracy } : {}),
      at: presence.at,
      live: now.getTime() - presence.at.getTime() <= STALE_AFTER_MS,
      lastKnown: false,
    };
  } else if (lastTrack?.last) {
    position = { lat: lastTrack.last.lat, lng: lastTrack.last.lng, at: lastTrack.last.at, live: false, lastKnown: true };
  }

  const branchIds = [...new Set(jobs.map((job) => (job.branchId ? String(job.branchId) : "")).filter(Boolean))];
  const branches = branchIds.length
    ? await InventoryLocation.find({ _id: { $in: branchIds } })
        .select("geo")
        .lean<Array<{ _id: unknown; geo?: unknown }>>()
    : [];
  const branchPoint = new Map(branches.map((branch) => [String(branch._id), latLngFromGeoPoint(branch.geo)]));

  const open: Array<{ job: IDeliveryJob; stop: JobRouteStop }> = [];
  for (const job of jobs) {
    const stop = nextStop(job, await isConsignmentCancelled(job));
    if (stop) open.push({ job, stop });
  }
  const stops: RiderLiveStop[] = open.map(({ job, stop }, index) => {
    const point =
      stop === "customer"
        ? readPin({ lat: job.destination?.lat, lng: job.destination?.lng })
        : job.branchId
          ? branchPoint.get(String(job.branchId))
          : undefined;
    return {
      jobId: String(job._id),
      ...(job.orderNumber ? { orderNumber: job.orderNumber } : {}),
      status: job.status,
      sequence: index + 1,
      stop,
      ...(point ? { point } : {}),
      estimated: false,
    };
  });

  let route: RiderLiveView["route"];
  let routeNote: string | undefined;
  const onDuty = Boolean(profile?.onDuty);
  const first = open[0];
  if (first && position?.live && onDuty) {
    try {
      const found: JobRoute = await routeForJob({ job: first.job, from: { lat: position.lat, lng: position.lng } });
      route = {
        jobId: String(first.job._id),
        stop: found.stop,
        path: found.path as Array<[number, number]>,
        distanceMeters: found.distanceMeters,
        durationSeconds: found.durationSeconds,
      };
    } catch (error) {
      if (!(error instanceof JobRouteError)) throw error;
      routeNote = error.message;
    }
  } else if (first && !position) {
    routeNote = "The rider's position is not known yet.";
  }

  // ETAs: the route's time for the first stop, then a straight line from stop to stop.
  let clock = now.getTime();
  let from: MapPoint | undefined = position?.live ? { lat: position.lat, lng: position.lng } : undefined;
  for (const entry of stops) {
    if (!entry.point) continue;
    if (entry === stops[0] && route) {
      clock += route.durationSeconds * 1000;
    } else if (from) {
      const estimate = estimateArrival({
        from,
        to: entry.point,
        vehicleType: profile?.vehicleType,
        roadFactor: 1.3,
        now: new Date(clock),
      });
      clock = estimate.at.getTime();
      entry.estimated = true;
    } else {
      continue;
    }
    entry.etaAt = new Date(clock);
    entry.etaMinutes = Math.max(Math.round((clock - now.getTime()) / 60_000), 0);
    from = entry.point;
  }

  return {
    riderId,
    maps: publicMapsConfig(mapsConfig, { deliveryEnabled: Boolean(settings.delivery?.enabled) }),
    tracking,
    onDuty,
    ...(position ? { position } : {}),
    stops,
    ...(route ? { route } : {}),
    ...(routeNote ? { routeNote } : {}),
    generatedAt: now,
  };
}

export interface RiderTrailView {
  riderId: string;
  /** The store keeps no tracking (Settings → Maps), so there is nothing to show. */
  enabled: boolean;
  from: Date;
  to: Date;
  trails: Array<{
    jobId: string;
    orderNumber?: string;
    points: Array<{ lat: number; lng: number; at: Date }>;
    distanceKm: number;
  }>;
}

export const MAX_TRAIL_WINDOW_MS = 7 * 24 * 3_600_000;
const DEFAULT_TRAIL_WINDOW_MS = 24 * 3_600_000;
const MAX_TRAIL_JOBS = 50;

export function parseTrailWindow(
  fromRaw: string | null,
  toRaw: string | null,
  now: Date = new Date(),
): { from: Date; to: Date } {
  const to = toRaw ? new Date(toRaw) : now;
  const from = fromRaw ? new Date(fromRaw) : new Date(to.getTime() - DEFAULT_TRAIL_WINDOW_MS);
  if (Number.isNaN(to.getTime())) throw new ValidationError({ to: ["Use a date and time for the end of the window."] });
  if (Number.isNaN(from.getTime())) throw new ValidationError({ from: ["Use a date and time for the start of the window."] });
  if (from >= to) throw new ValidationError({ from: ["The window must start before it ends."] });
  if (to.getTime() - from.getTime() > MAX_TRAIL_WINDOW_MS) {
    throw new ValidationError({ from: ["The window can be at most 7 days."] });
  }
  return { from, to };
}

/** The points recorded for the rider's jobs inside a window; idle positions are not stored and are not invented. */
export async function readRiderTrail(params: { riderId: string; from: Date; to: Date }): Promise<RiderTrailView> {
  await connectDB();
  const enabled = trackingRuleOf(await getSettings()) !== "off";
  const base = { riderId: params.riderId, enabled, from: params.from, to: params.to };
  if (!enabled) return { ...base, trails: [] };
  const tracks = await RiderTrack.find({
    riderId: params.riderId,
    lastAt: { $gte: params.from },
    startedAt: { $lte: params.to },
  })
    .sort({ startedAt: 1 })
    .limit(MAX_TRAIL_JOBS)
    .lean<IRiderTrack[]>();
  const jobs = tracks.length
    ? await DeliveryJob.find({ _id: { $in: tracks.map((track) => track.jobId) } })
        .select("orderNumber")
        .lean<Array<{ _id: unknown; orderNumber?: string }>>()
    : [];
  const orderOf = new Map(jobs.map((job) => [String(job._id), job.orderNumber]));
  const trails = tracks
    .map((track) => {
      const points = track.points
        .filter((point) => point.at >= params.from && point.at <= params.to)
        .map((point) => ({ lat: point.lat, lng: point.lng, at: point.at }));
      let distance = 0;
      for (let i = 1; i < points.length; i += 1) distance += haversineKm(points[i - 1], points[i]);
      const orderNumber = orderOf.get(String(track.jobId));
      return {
        jobId: String(track.jobId),
        ...(orderNumber ? { orderNumber } : {}),
        points,
        distanceKm: Math.round(distance * 100) / 100,
      };
    })
    .filter((trail) => trail.points.length > 0);
  return { ...base, trails };
}
