import { ConflictError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { distanceKm as haversineKm } from "@/lib/locations/vendor-geo";
import { liveTrackingRule, resolveMapsConfig } from "@/lib/maps/config";
import { isUsablePoint, type MapPoint } from "@/lib/maps/types";
import { DELIVERY_JOB_STATUS, DeliveryJob } from "@/models/delivery-job.model";
import { RiderPresence } from "@/models/rider-presence.model";
import { RiderTrack, TRACK_MAX_POINTS, type IRiderTrackPoint } from "@/models/rider-track.model";
import { getSettings, type ISettings } from "@/models/settings.model";

/**
 * Live tracking (module spec §11, §19). While on duty the Rider app sends the
 * rider's location in batches — every 10–15 seconds while carrying a parcel,
 * about once a minute otherwise. The server keeps two things: the rider's
 * latest position (RiderPresence), and the route of each parcel they carry
 * (RiderTrack, from pickup). The store decides who sees it: dispatch and
 * customers, dispatch only, or no one — and with it off nothing is kept.
 */
export const CARRYING_INTERVAL_SECONDS = 12;
export const IDLE_INTERVAL_SECONDS = 60;
export const LOCATION_BATCH_MAX = 50;

/** A reading older than this is not worth keeping (a phone that was offline for a shift). */
const MAX_AGE_MS = 6 * 60 * 60_000;
/** A phone clock this far ahead is believed to be a little ahead; further, and the reading is "now". */
const FUTURE_SKEW_MS = 2 * 60_000;
/** A rider whose last reading is older than this is shown as not live. */
export const STALE_AFTER_MS = 3 * 60_000;

/** A route keeps a point only when it adds something: far enough away, or a while since the last. */
const MIN_GAP_MS = 8_000;
const MIN_MOVE_KM = 0.01;
const HEARTBEAT_MS = 60_000;

export interface LocationPoint extends MapPoint {
  at: Date;
  accuracy?: number;
  speed?: number;
  heading?: number;
}

export type TrackingRule = "dispatch_and_customers" | "dispatch_only" | "off";

/** What the store lets be tracked, with rider delivery on. */
export function trackingRuleOf(settings: Pick<ISettings, "maps" | "delivery">): TrackingRule {
  return liveTrackingRule(resolveMapsConfig(settings.maps), Boolean(settings.delivery?.enabled));
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * The readings a request sent, fit to keep: real places, real times (a clock
 * ahead of ours is brought back to now; one from a shift ago is dropped), in
 * time order, one per instant.
 */
export function cleanLocationPoints(raw: ReadonlyArray<Record<string, unknown>>, now: Date): LocationPoint[] {
  const points: LocationPoint[] = [];
  for (const entry of raw.slice(0, LOCATION_BATCH_MAX)) {
    if (!isUsablePoint(entry.lat, entry.lng)) continue;
    const time = typeof entry.at === "string" || entry.at instanceof Date ? new Date(entry.at as string).getTime() : NaN;
    if (!Number.isFinite(time)) continue;
    const at = new Date(time > now.getTime() + FUTURE_SKEW_MS ? now.getTime() : time);
    if (now.getTime() - at.getTime() > MAX_AGE_MS) continue;
    points.push({
      lat: entry.lat as number,
      lng: entry.lng as number,
      at,
      ...(finite(entry.accuracy) && entry.accuracy >= 0 ? { accuracy: entry.accuracy } : {}),
      ...(finite(entry.speed) && entry.speed >= 0 ? { speed: entry.speed } : {}),
      ...(finite(entry.heading) && entry.heading >= 0 && entry.heading <= 360 ? { heading: entry.heading } : {}),
    });
  }
  points.sort((a, b) => a.at.getTime() - b.at.getTime());
  return points.filter((point, index) => index === points.length - 1 || points[index + 1].at.getTime() !== point.at.getTime());
}

/** The readings worth adding to a route that ends at `last`. */
export function thinPoints(last: IRiderTrackPoint | undefined | null, points: readonly LocationPoint[]): LocationPoint[] {
  const kept: LocationPoint[] = [];
  let anchor: { lat: number; lng: number; at: Date } | undefined | null = last;
  for (const point of points) {
    if (!anchor) {
      kept.push(point);
      anchor = point;
      continue;
    }
    const gap = point.at.getTime() - anchor.at.getTime();
    if (gap <= 0) continue;
    const moved = haversineKm(anchor, point);
    if ((gap >= MIN_GAP_MS && moved >= MIN_MOVE_KM) || gap >= HEARTBEAT_MS) {
      kept.push(point);
      anchor = point;
    }
  }
  return kept;
}

const isDuplicateKey = (error: unknown) => (error as { code?: number } | null)?.code === 11000;

export interface RecordedLocations {
  /** How many readings were fit to keep. */
  accepted: number;
  /** `off` when the store keeps no tracking: the app should stop sending. */
  tracking: "on" | "off";
}

/**
 * Takes a batch from the Rider app: the latest reading replaces the rider's
 * position (never an older one over a newer), and each parcel they carry
 * gets the readings from its pickup on. Only while on duty — the caller
 * checks — and only while the store tracks at all.
 */
export async function recordRiderLocations(params: {
  riderId: string;
  points: ReadonlyArray<Record<string, unknown>>;
  now?: Date;
}): Promise<RecordedLocations> {
  const now = params.now ?? new Date();
  await connectDB();
  const settings = await getSettings();
  const points = cleanLocationPoints(params.points, now);
  if (trackingRuleOf(settings) === "off") return { accepted: points.length, tracking: "off" };
  if (!points.length) return { accepted: 0, tracking: "on" };

  const latest = points[points.length - 1];
  try {
    await RiderPresence.findOneAndUpdate(
      { riderId: params.riderId, at: { $lt: latest.at } },
      {
        $set: {
          lat: latest.lat,
          lng: latest.lng,
          // The same position as GeoJSON [lng, lat], for the engine's $geoNear.
          point: { type: "Point", coordinates: [latest.lng, latest.lat] },
          at: latest.at,
          receivedAt: now,
          ...(latest.accuracy !== undefined ? { accuracy: latest.accuracy } : {}),
          ...(latest.speed !== undefined ? { speed: latest.speed } : {}),
          ...(latest.heading !== undefined ? { heading: latest.heading } : {}),
        },
        ...(latest.accuracy === undefined || latest.speed === undefined || latest.heading === undefined
          ? {
              $unset: {
                ...(latest.accuracy === undefined ? { accuracy: 1 } : {}),
                ...(latest.speed === undefined ? { speed: 1 } : {}),
                ...(latest.heading === undefined ? { heading: 1 } : {}),
              },
            }
          : {}),
      },
      { upsert: true },
    );
  } catch (error) {
    // A newer reading is already there (the filter did not match, and the insert met the unique index).
    if (!isDuplicateKey(error)) throw error;
  }

  const carried = await DeliveryJob.find({
    riderId: params.riderId,
    status: { $in: [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT] },
  })
    .select("orderId pickedUpAt")
    .lean<Array<{ _id: unknown; orderId?: unknown; pickedUpAt?: Date }>>();
  for (const job of carried) {
    const since = job.pickedUpAt ? job.pickedUpAt.getTime() : 0;
    const fromPickup = points.filter((point) => point.at.getTime() >= since);
    if (!fromPickup.length) continue;
    const track = await RiderTrack.findOne({ jobId: job._id }).select("last").lean<{ last?: IRiderTrackPoint } | null>();
    const kept = thinPoints(track?.last, fromPickup);
    if (!kept.length) continue;
    const newest = kept[kept.length - 1];
    try {
      await RiderTrack.updateOne(
        { jobId: job._id },
        {
          $push: {
            points: {
              $each: kept.map((point) => ({
                lat: point.lat,
                lng: point.lng,
                at: point.at,
                ...(point.accuracy !== undefined ? { accuracy: point.accuracy } : {}),
              })),
              $slice: -TRACK_MAX_POINTS,
            },
          },
          $set: {
            last: { lat: newest.lat, lng: newest.lng, at: newest.at },
            lastAt: newest.at,
          },
          $setOnInsert: {
            riderId: params.riderId,
            ...(job.orderId ? { orderId: job.orderId } : {}),
            startedAt: kept[0].at,
          },
        },
        { upsert: true },
      );
    } catch (error) {
      // Two batches started the route together: this one's readings wait for the next.
      if (!isDuplicateKey(error)) throw error;
    }
  }
  return { accepted: points.length, tracking: "on" };
}

/** Going off duty ends the sharing: the rider's position is removed (module spec §11). Never throws. */
export async function clearRiderPresence(riderId: unknown): Promise<void> {
  try {
    await connectDB();
    await RiderPresence.deleteOne({ riderId });
  } catch (error) {
    console.error("Could not clear a rider's position", riderId, error);
  }
}

/** The refusal for a batch from a rider who is off duty: nothing is shared then. */
export const notOnDuty = () =>
  new ConflictError("Go on duty to share your location.", { reason: "NOT_ON_DUTY" });

// ---------------------------------------------------------------- arrival

/** How fast each kind of vehicle covers a city's roads, in km/h. */
const SPEED_KMH: Record<string, number> = { bicycle: 12, motorbike: 25, car: 25, van: 22, on_foot: 5 };
const DEFAULT_SPEED_KMH = 20;
/** Handing the parcel over takes a moment. */
const HANDOVER_MINUTES = 2;

/**
 * When a rider will arrive (module spec §11, "an estimated arrival time"): the
 * straight line to the pin × the store's road factor, at the vehicle's pace,
 * and a moment to hand over. No map provider is asked: this is read every few
 * seconds by every customer following a parcel, and the estimate moves with
 * the rider anyway.
 */
export function estimateArrival(params: {
  from: MapPoint;
  to: MapPoint;
  vehicleType?: string | null;
  roadFactor: number;
  now: Date;
}): { minutes: number; at: Date } {
  const factor = Number.isFinite(params.roadFactor) && params.roadFactor > 0 ? params.roadFactor : 1.3;
  const speed = (params.vehicleType && SPEED_KMH[params.vehicleType]) || DEFAULT_SPEED_KMH;
  const km = haversineKm(params.from, params.to) * factor;
  const minutes = Math.min(Math.max(Math.ceil((km / speed) * 60) + HANDOVER_MINUTES, 1), 240);
  return { minutes, at: new Date(params.now.getTime() + minutes * 60_000) };
}
