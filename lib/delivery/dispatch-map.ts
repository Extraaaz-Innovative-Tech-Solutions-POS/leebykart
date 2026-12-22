import { NotFoundError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { findDefaultVendorIdReadOnly } from "@/lib/vendors/multi-vendor";
import { distanceKm as haversineKm, latLngFromGeoPoint } from "@/lib/locations/vendor-geo";
import { publicMapsConfig, resolveMapsConfig, type PublicMapsConfig } from "@/lib/maps/config";
import { readPin } from "@/lib/maps/pin";
import { DeliveryJob, OPEN_DELIVERY_JOB_STATUSES } from "@/models/delivery-job.model";
import { InventoryLocation } from "@/models/inventory-location.model";
import { RiderPresence, type IRiderPresence } from "@/models/rider-presence.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { RiderTrack, type IRiderTrack } from "@/models/rider-track.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { STALE_AFTER_MS, trackingRuleOf, type TrackingRule } from "./tracking";

/**
 * What the dispatch map draws (module spec §11, §12, §19): the open jobs as
 * pins, the riders on duty at their live position, the branches and the zones;
 * and one parcel's route. Seen by whoever may view dispatch. The riders'
 * positions are there while the store tracks at all (Settings → Maps).
 */
export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface DispatchMapQuery {
  /** Only what is inside the box: jobs by destination, riders by position. */
  bbox?: MapBounds;
  /** Only riders whose position changed after this time (a delta; jobs, branches and zones are still all there). */
  since?: Date;
}

/** `bbox=west,south,east,north` in degrees; anything off (wrong count, out of range, south above north) is no box. */
export function parseBbox(raw: string | null | undefined): MapBounds | undefined {
  if (!raw) return undefined;
  const parts = raw.split(",").map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) return undefined;
  const [west, south, east, north] = parts;
  if (south < -90 || north > 90 || south > north || west < -180 || east > 180) return undefined;
  return { west, south, east, north };
}

/** `since=` as an ISO time or epoch milliseconds; anything else is no cursor. */
export function parseSince(raw: string | null | undefined): Date | undefined {
  if (!raw) return undefined;
  const date = new Date(/^[0-9]+$/.test(raw) ? Number(raw) : raw);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export interface DispatchMapSnapshot {
  maps: PublicMapsConfig;
  tracking: TrackingRule;
  jobs: Array<{
    id: string;
    orderNumber?: string;
    status: string;
    riderId?: string;
    branchId?: string;
    zoneId?: string;
    point?: { lat: number; lng: number };
    amountDue: number;
    currency?: string;
  }>;
  /** Open jobs with no point on the map yet: the address could not be located. */
  unlocated: number;
  riders: Array<{
    id: string;
    name: string;
    phone?: string;
    vehicleType?: string;
    openJobs: number;
    branchIds: string[];
    zoneIds: string[];
    position?: { lat: number; lng: number; accuracy?: number; heading?: number; at: Date; live: boolean };
  }>;
  branches: Array<{ id: string; name: string; point: { lat: number; lng: number } }>;
  zones: Array<{
    id: string;
    name: string;
    color: string;
    priority: number;
    branchId?: string;
    polygon: Array<[number, number]>;
  }>;
}

const MAX_JOBS = 500;
const MAX_RIDERS = 500;

export async function readDispatchMap(
  now: Date = new Date(),
  query: DispatchMapQuery = {},
): Promise<DispatchMapSnapshot> {
  const { bbox, since } = query;
  await connectDB();
  const settings = await getSettings();
  const tracking = trackingRuleOf(settings);
  const vendorId = await findDefaultVendorIdReadOnly().catch(() => null);

  const [jobRows, profiles, locations] = await Promise.all([
    DeliveryJob.find({
      status: { $in: OPEN_DELIVERY_JOB_STATUSES },
      ...(bbox
        ? {
            "destination.lat": { $gte: bbox.south, $lte: bbox.north },
            "destination.lng": { $gte: bbox.west, $lte: bbox.east },
          }
        : {}),
    })
      .select("orderNumber status riderId branchId zoneId destination amountDue currency")
      .sort({ createdAt: -1 })
      .limit(MAX_JOBS)
      .lean<
        Array<{
          _id: unknown;
          orderNumber?: string;
          status: string;
          riderId?: unknown;
          branchId?: unknown;
          zoneId?: string;
          destination?: { lat?: number; lng?: number };
          amountDue?: number;
          currency?: string;
        }>
      >(),
    RiderProfile.find({ isActive: true, onDuty: true })
      .select("userId vehicleType locationIds zoneIds")
      .limit(MAX_RIDERS)
      .lean<Array<{ userId: unknown; vehicleType?: string; locationIds?: string[]; zoneIds?: string[] }>>(),
    vendorId
      ? InventoryLocation.find({ vendorId, isActive: true })
          .select("name geo")
          .limit(200)
          .lean<Array<{ _id: unknown; name: string; geo?: unknown }>>()
      : [],
  ]);

  const allRiderIds = profiles.map((profile) => String(profile.userId));
  const presences =
    tracking !== "off" && allRiderIds.length
      ? await RiderPresence.find({
          riderId: { $in: allRiderIds },
          ...(bbox ? { lat: { $gte: bbox.south, $lte: bbox.north }, lng: { $gte: bbox.west, $lte: bbox.east } } : {}),
          ...(since ? { at: { $gt: since } } : {}),
        }).lean<IRiderPresence[]>()
      : ([] as IRiderPresence[]);
  // A box or a cursor narrows the riders to those with a position that fits it.
  const shown = bbox || since ? new Set(presences.map((presence) => String(presence.riderId))) : null;
  const shownProfiles = shown ? profiles.filter((profile) => shown.has(String(profile.userId))) : profiles;
  const riderIds = shownProfiles.map((profile) => String(profile.userId));
  const users = riderIds.length
    ? await User.find({ _id: { $in: riderIds } }).select("name phone").lean<Array<{ _id: unknown; name?: string; phone?: string }>>()
    : [];
  const nameOf = new Map(users.map((user) => [String(user._id), user.name ?? "Rider"]));
  const phoneOf = new Map(users.flatMap((user) => (user.phone ? [[String(user._id), user.phone] as const] : [])));
  const presenceOf = new Map(presences.map((presence) => [String(presence.riderId), presence]));
  const openJobsOf = new Map<string, number>();
  for (const job of jobRows) {
    if (job.riderId) openJobsOf.set(String(job.riderId), (openJobsOf.get(String(job.riderId)) ?? 0) + 1);
  }

  const jobs = jobRows.map((job) => {
    const point = readPin({ lat: job.destination?.lat, lng: job.destination?.lng });
    return {
      id: String(job._id),
      ...(job.orderNumber ? { orderNumber: job.orderNumber } : {}),
      status: job.status,
      ...(job.riderId ? { riderId: String(job.riderId) } : {}),
      ...(job.branchId ? { branchId: String(job.branchId) } : {}),
      ...(job.zoneId ? { zoneId: job.zoneId } : {}),
      ...(point ? { point } : {}),
      amountDue: job.amountDue ?? 0,
      ...(job.currency ? { currency: job.currency } : {}),
    };
  });

  return {
    maps: publicMapsConfig(resolveMapsConfig(settings.maps), { deliveryEnabled: Boolean(settings.delivery?.enabled) }),
    tracking,
    jobs,
    unlocated: jobs.filter((job) => !job.point).length,
    riders: shownProfiles.map((profile) => {
      const id = String(profile.userId);
      const presence = presenceOf.get(id);
      return {
        id,
        name: nameOf.get(id) ?? "Rider",
        ...(phoneOf.get(id) ? { phone: phoneOf.get(id) } : {}),
        ...(profile.vehicleType ? { vehicleType: profile.vehicleType } : {}),
        openJobs: openJobsOf.get(id) ?? 0,
        branchIds: profile.locationIds ?? [],
        zoneIds: profile.zoneIds ?? [],
        ...(presence
          ? {
              position: {
                lat: presence.lat,
                lng: presence.lng,
                ...(presence.accuracy !== undefined ? { accuracy: presence.accuracy } : {}),
                ...(presence.heading !== undefined ? { heading: presence.heading } : {}),
                at: presence.at,
                live: now.getTime() - presence.at.getTime() <= STALE_AFTER_MS,
              },
            }
          : {}),
      };
    }),
    branches: locations.flatMap((location) => {
      const point = latLngFromGeoPoint(location.geo);
      return point ? [{ id: String(location._id), name: location.name, point }] : [];
    }),
    zones: (settings.delivery?.zones ?? []).map((zone) => ({
      id: zone.id,
      name: zone.name,
      color: zone.color,
      priority: zone.priority ?? 0,
      ...(zone.branchId ? { branchId: String(zone.branchId) } : {}),
      polygon: zone.polygon ?? [],
    })),
  };
}

export interface JobTrackView {
  jobId: string;
  riderId: string;
  status: string;
  /** The store tracks (a route is kept) — false when Settings → Maps has tracking off. */
  enabled: boolean;
  points: Array<{ lat: number; lng: number; at: Date; accuracy?: number }>;
  startedAt?: Date;
  lastAt?: Date;
  destination?: { lat: number; lng: number };
  branch?: { lat: number; lng: number };
  /** Straight-line kilometres along the points, for a sense of the trip. */
  distanceKm: number;
}

/** A rider's route for one job (module spec §19, `GET /riders/{id}/track`). */
export async function readJobTrack(params: { riderId: string; jobId: string }): Promise<JobTrackView> {
  await connectDB();
  const job = await DeliveryJob.findOne({ _id: params.jobId, riderId: params.riderId })
    .select("status destination branchId")
    .lean<{ _id: unknown; status: string; destination?: { lat?: number; lng?: number }; branchId?: unknown } | null>();
  if (!job) throw new NotFoundError("Job");
  const settings = await getSettings();
  const enabled = trackingRuleOf(settings) !== "off";
  const [track, branch] = await Promise.all([
    enabled ? RiderTrack.findOne({ jobId: job._id }).lean<IRiderTrack | null>() : null,
    job.branchId ? InventoryLocation.findById(job.branchId).select("geo").lean<{ geo?: unknown } | null>() : null,
  ]);
  const points = (track?.points ?? []).map((point) => ({
    lat: point.lat,
    lng: point.lng,
    at: point.at,
    ...(point.accuracy !== undefined ? { accuracy: point.accuracy } : {}),
  }));
  let distance = 0;
  for (let i = 1; i < points.length; i += 1) distance += haversineKm(points[i - 1], points[i]);
  const destination = readPin({ lat: job.destination?.lat, lng: job.destination?.lng });
  const branchPoint = latLngFromGeoPoint(branch?.geo);
  return {
    jobId: String(job._id),
    riderId: params.riderId,
    status: job.status,
    enabled,
    points,
    ...(track ? { startedAt: track.startedAt, lastAt: track.lastAt } : {}),
    ...(destination ? { destination } : {}),
    ...(branchPoint ? { branch: branchPoint } : {}),
    distanceKm: Math.round(distance * 100) / 100,
  };
}
