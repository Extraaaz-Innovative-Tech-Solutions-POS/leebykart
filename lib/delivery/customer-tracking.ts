import { connectDB } from "@/lib/db";
import { readPin } from "@/lib/maps/pin";
import { DELIVERY_JOB_STATUS, DeliveryJob } from "@/models/delivery-job.model";
import { RiderPresence, type IRiderPresence } from "@/models/rider-presence.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { STALE_AFTER_MS, estimateArrival, trackingRuleOf } from "./tracking";
import { createOrderTrackingToken } from "./tracking-token";

/**
 * Following the rider (module spec §11, §20): from pickup to delivery, the
 * order page, guest order tracking and the customer app show the rider on a
 * live map, the customer's own pin and an estimated arrival time.
 *
 * What a customer may see is narrow on purpose. Only their own order's
 * parcels; only the ones a rider has picked up and not yet delivered (after
 * delivery the rider's position is no longer shown); only the rider's first
 * name; and nothing at all unless the store shows tracking to customers
 * (Settings → Maps). The rider's route history is never part of it, only the
 * latest position.
 */
export interface LiveParcel {
  jobId: string;
  riderFirstName?: string;
  position?: { lat: number; lng: number; at: Date; live: boolean };
  /** The customer's own pin. */
  destination?: { lat: number; lng: number };
  etaMinutes?: number;
  etaAt?: Date;
}

export interface LiveTracking {
  /** The store shows tracking to customers. */
  enabled: boolean;
  parcels: LiveParcel[];
}

/** The wire form of what a customer may follow: dates as ISO strings. */
export function toLiveTrackingView(tracking: LiveTracking) {
  return {
    enabled: tracking.enabled,
    parcels: tracking.parcels.map((parcel) => ({
      jobId: parcel.jobId,
      ...(parcel.riderFirstName ? { riderFirstName: parcel.riderFirstName } : {}),
      ...(parcel.position ? { position: { ...parcel.position, at: parcel.position.at.toISOString() } } : {}),
      ...(parcel.destination ? { destination: parcel.destination } : {}),
      ...(parcel.etaMinutes !== undefined ? { etaMinutes: parcel.etaMinutes } : {}),
      ...(parcel.etaAt ? { etaAt: parcel.etaAt.toISOString() } : {}),
    })),
  };
}

/**
 * The token a guest follows their parcel with, once a rider has it and the
 * store shows tracking to customers; nothing otherwise. step is the order's
 * delivery step (lib/orders/order-delivery-view.ts).
 */
export async function liveTrackingTokenFor(orderId: string, step: string | undefined | null): Promise<string | undefined> {
  if (step !== "ON_THE_WAY" && step !== "ATTEMPT_FAILED") return undefined;
  const settings = await getSettings();
  if (trackingRuleOf(settings) !== "dispatch_and_customers") return undefined;
  return createOrderTrackingToken(orderId) ?? undefined;
}

const firstNameOf = (name?: string | null) => (name ?? "").trim().split(/\s+/)[0] || undefined;

export async function readLiveTracking(params: { orderId: unknown; now?: Date }): Promise<LiveTracking> {
  const now = params.now ?? new Date();
  await connectDB();
  const settings = await getSettings();
  if (trackingRuleOf(settings) !== "dispatch_and_customers") return { enabled: false, parcels: [] };

  const jobs = await DeliveryJob.find({ orderId: params.orderId, status: { $in: [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT] } })
    .select("riderId destination")
    .lean<Array<{ _id: unknown; riderId?: unknown; destination?: { lat?: number; lng?: number } }>>();
  if (!jobs.length) return { enabled: true, parcels: [] };

  const riderIds = [...new Set(jobs.map((job) => String(job.riderId)).filter(Boolean))];
  const [users, profiles, presences] = await Promise.all([
    User.find({ _id: { $in: riderIds } }).select("name").lean<Array<{ _id: unknown; name?: string }>>(),
    RiderProfile.find({ userId: { $in: riderIds } }).select("userId vehicleType").lean<Array<{ userId: unknown; vehicleType?: string }>>(),
    RiderPresence.find({ riderId: { $in: riderIds } }).lean<IRiderPresence[]>(),
  ]);
  const nameOf = new Map(users.map((user) => [String(user._id), user.name]));
  const vehicleOf = new Map(profiles.map((profile) => [String(profile.userId), profile.vehicleType]));
  const presenceOf = new Map(presences.map((presence) => [String(presence.riderId), presence]));

  return {
    enabled: true,
    parcels: jobs.map((job): LiveParcel => {
      const riderId = String(job.riderId);
      const presence = presenceOf.get(riderId);
      const destination = readPin({ lat: job.destination?.lat, lng: job.destination?.lng });
      const position = presence
        ? { lat: presence.lat, lng: presence.lng, at: presence.at, live: now.getTime() - presence.at.getTime() <= STALE_AFTER_MS }
        : undefined;
      const arrival =
        position && destination
          ? estimateArrival({
              from: position,
              to: destination,
              vehicleType: vehicleOf.get(riderId),
              roadFactor: settings.delivery?.roadFactor ?? 1.3,
              now,
            })
          : undefined;
      const riderFirstName = firstNameOf(nameOf.get(riderId));
      return {
        jobId: String(job._id),
        ...(riderFirstName ? { riderFirstName } : {}),
        ...(position ? { position } : {}),
        ...(destination ? { destination } : {}),
        ...(arrival ? { etaMinutes: arrival.minutes, etaAt: arrival.at } : {}),
      };
    }),
  };
}
