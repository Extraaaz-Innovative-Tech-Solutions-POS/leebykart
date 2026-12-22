import type { PipelineStage } from "mongoose";
import { runRiderTransaction } from "@/lib/db-transaction";
import { connectDB } from "@/lib/db";
import { distanceKm as haversineKm, latLngFromGeoPoint, type LatLng } from "@/lib/locations/vendor-geo";
import {
  DeliveryJob,
  DELIVERY_ATTENTION_REASON,
  DELIVERY_JOB_STATUS,
  OPEN_DELIVERY_JOB_STATUSES,
  type IDeliveryJob,
} from "@/models/delivery-job.model";
import { InventoryLocation } from "@/models/inventory-location.model";
import { RiderPresence } from "@/models/rider-presence.model";
import { RiderProfile, type IRiderProfile } from "@/models/rider-profile.model";
import { RiderWallet } from "@/models/rider-wallet.model";
import { getSettings, type IDispatchSettings, type ISettingsData } from "@/models/settings.model";
import { cancelUnpickedJob, jobsWithCancelledOrders } from "./cancellation";
import { historyEvent } from "./history";
import { notifyDispatchersDeclinedOut, notifyRiderOfOffer } from "./notify-offers";
import { notifyDispatchersNoRider, notifyRiderOfJob } from "./notify";
import { expireLapsedOffers } from "./offer-sweep";
import { flagAttention, offerJob } from "./offers";
import { BALANCE_TOLERANCE, resolveBalanceFloor } from "./top-ups";

/**
 * The dispatch engine (Delivery v2, PLAN §4.3): who a job can go to, in what
 * order, and the claim that gives it to one rider without ever exceeding that
 * rider's limit.
 *
 * - Hard filters are ONE aggregation, not a query per rider: `$geoNear` on the
 *   riders' live positions, then the rider's profile and wallet joined in and
 *   every rule applied in the database ({@link candidatePipeline}).
 * - The survivors are ranked by a weighted cost ({@link rankRiders}); the
 *   lowest wins, ties go to whoever has waited longest.
 * - With stacking on, a rider already carrying from the job's branch is
 *   offered a second job only when it fits ({@link stackDetourKm}).
 * - {@link claim} is conditional writes on the rider and on the job, never
 *   check-then-write.
 */

/** What one engine run did, per run (a branch, or all of them). */
export interface DispatchRunSummary {
  /** The branch the run worked, or `undefined` for the jobs that have no branch. */
  branchId?: string;
  /** Jobs read from the queue. */
  jobsConsidered: number;
  /** Offers made (offer mode) or riders assigned (direct mode). */
  offersMade: number;
  /** Offers that lapsed and were passed on. */
  offersExpired: number;
  /** Jobs that now need a dispatcher (`attention`). */
  escalated: number;
  /** Riders assigned outright (direct mode). */
  assigned: number;
  /** Jobs nobody could take in this run. */
  unassignable: number;
  /** The run did nothing because another run held the branch's lease. */
  skipped: boolean;
}

/** A rider the job could go to, best first. */
export interface DispatchCandidate {
  riderId: string;
  /** Weighted cost: lower wins. */
  score: number;
  /** Road estimate (straight line times the store's road factor) from the rider to the pickup; the added detour for a stacked job; 0 when the pickup has no location. */
  distanceKm: number;
  openJobs: number;
  /** The rider already carries from this branch and this job rides along. */
  stacked?: boolean;
}

/** The outcome of an atomic claim. */
export type DispatchClaimResult =
  | { claimed: true; job: IDeliveryJob }
  | { claimed: false; reason: "JOB_TAKEN" | "RIDER_AT_LIMIT" | "RIDER_UNAVAILABLE" };

/** Who or what is assigning: kept in the job's history. */
export type DispatchClaimSource = "manual" | "auto" | "offer";

export interface DispatchClaimOptions {
  assignedBy?: unknown;
  source?: DispatchClaimSource;
  /** A tighter limit than the rider's own, such as the stacking cap. */
  maxJobs?: number;
  /** The store's default limit; read from settings when absent. */
  defaultMaxJobs?: number;
}

/** A job as the engine reads it. */
export type DispatchJobFacts = Pick<IDeliveryJob, "_id" | "amountDue"> &
  Partial<Pick<IDeliveryJob, "branchId" | "zoneId" | "readyAt" | "createdAt" | "destination" | "declines">>;

/** A rider's position older than this is not a live position. */
export const PRESENCE_MAX_AGE_MS = 10 * 60_000;
/** Minutes since a last delivery after which waiting no longer counts for more. */
export const IDLE_CAP_MINUTES = 240;

export const DISPATCH_DEFAULTS: IDispatchSettings = {
  mode: "direct",
  offerTimeoutSeconds: 45,
  maxOfferRounds: 5,
  searchRadiusKm: 8,
  escalateAfterMinutes: 10,
  weights: { distance: 0.5, load: 0.2, fairness: 0.2, acceptance: 0.1 },
  stacking: { enabled: false, maxPerRider: 2, windowMinutes: 10, maxDetourKm: 2 },
};

/** The dispatch settings with anything missing filled from the defaults. */
export function dispatchSettingsOf(settings: Pick<ISettingsData, "delivery">): IDispatchSettings {
  const own = (settings.delivery?.dispatch ?? {}) as Partial<IDispatchSettings>;
  return {
    ...DISPATCH_DEFAULTS,
    ...own,
    weights: { ...DISPATCH_DEFAULTS.weights, ...own.weights },
    stacking: { ...DISPATCH_DEFAULTS.stacking, ...own.stacking },
  };
}

// ---------------------------------------------------------------------------
// Hard filters: one aggregation
// ---------------------------------------------------------------------------

type Stage = Record<string, unknown>;

export interface CandidatePipelineInput {
  job: DispatchJobFacts;
  /** Where the parcel is picked up; without it there is no distance filter. */
  pickup?: LatLng;
  radiusKm: number;
  now: Date;
  defaultMaxJobs: number;
  /** The store's cash ceiling for a rider (0 = none) and balance floor (null = none). */
  storeCashLimit: number;
  storeBalanceFloor: number | null;
  profilesCollection: string;
  walletsCollection: string;
}

/**
 * The hard filters of PLAN §4.3 as one aggregation over the riders' live
 * positions: active, on duty, documents not paused, a position no older than
 * {@link PRESENCE_MAX_AGE_MS} within `radiusKm` of the pickup, branch and zone
 * match, an open-job count under the limit, the wallet at or above its floor,
 * cash headroom for a cash job, and not among the job's declines. A pickup with
 * no location starts from the profiles instead and skips the distance.
 */
export function candidatePipeline(input: CandidatePipelineInput): Stage[] {
  const { job, pickup, radiusKm, now, defaultMaxJobs } = input;
  const declined = (job.declines ?? []).map((decline) => decline.riderId);
  const branch = job.branchId ? String(job.branchId) : undefined;
  const zone = job.zoneId;
  const cash = job.amountDue > 0;
  const none = (field: string) => ({ $eq: [{ $size: { $ifNull: [field, []] } }, 0] });

  const start: Stage[] = pickup
    ? [
        {
          $geoNear: {
            near: { type: "Point", coordinates: [pickup.lng, pickup.lat] },
            distanceField: "distanceM",
            maxDistance: radiusKm * 1000,
            spherical: true,
            query: {
              at: { $gte: new Date(now.getTime() - PRESENCE_MAX_AGE_MS) },
              ...(declined.length ? { riderId: { $nin: declined } } : {}),
            },
          },
        },
        { $lookup: { from: input.profilesCollection, localField: "riderId", foreignField: "userId", as: "profile" } },
        { $unwind: "$profile" },
      ]
    : [
        { $match: { isActive: true, onDuty: true, ...(declined.length ? { userId: { $nin: declined } } : {}) } },
        { $addFields: { profile: "$$ROOT", riderId: "$userId", distanceM: null } },
      ];

  return [
    ...start,
    { $lookup: { from: input.walletsCollection, localField: "riderId", foreignField: "riderId", as: "wallet" } },
    {
      $addFields: {
        wallet: { $arrayElemAt: ["$wallet", 0] },
        openJobs: { $ifNull: ["$profile.openJobs", 0] },
        maxJobs: { $ifNull: ["$profile.maxActiveJobs", defaultMaxJobs] },
        cashLimit: { $ifNull: ["$profile.cashLimit", input.storeCashLimit] },
        balanceFloor: { $ifNull: ["$profile.minimumBalance", input.storeBalanceFloor] },
      },
    },
    {
      $addFields: {
        cashHeld: { $ifNull: ["$wallet.cashHeld", 0] },
        balance: { $subtract: [{ $ifNull: ["$wallet.earnings", 0] }, { $ifNull: ["$wallet.cashHeld", 0] }] },
      },
    },
    {
      $match: {
        $expr: {
          $and: [
            { $eq: ["$profile.isActive", true] },
            { $eq: ["$profile.onDuty", true] },
            { $eq: [{ $ifNull: ["$profile.documentsPausedAt", null] }, null] },
            { $lt: ["$openJobs", "$maxJobs"] },
            ...(branch ? [{ $or: [none("$profile.locationIds"), { $in: [branch, "$profile.locationIds"] }] }] : []),
            ...(zone ? [{ $or: [none("$profile.zoneIds"), { $in: [zone, "$profile.zoneIds"] }] }] : []),
            { $or: [{ $eq: ["$balanceFloor", null] }, { $gte: ["$balance", { $subtract: ["$balanceFloor", BALANCE_TOLERANCE] }] }] },
            ...(cash ? [{ $or: [{ $lte: ["$cashLimit", 0] }, { $lt: ["$cashHeld", "$cashLimit"] }] }] : []),
          ],
        },
      },
    },
    {
      $project: {
        _id: 0,
        riderId: 1,
        distanceM: 1,
        openJobs: 1,
        maxJobs: 1,
        lastDeliveredAt: "$profile.lastDeliveredAt",
        offers: "$profile.stats.offers",
        accepts: "$profile.stats.accepts",
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

/** A rider who passed the hard filters, with what the score needs. */
export interface RankableRider {
  riderId: string;
  /** Road estimate to the pickup, or the detour for a stacked job. */
  distanceKm: number;
  openJobs: number;
  maxJobs: number;
  lastDeliveredAt?: Date;
  offers?: number;
  accepts?: number;
  stacked?: boolean;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * The weighted cost of PLAN §4.3, lowest first. Each part is 0 (best) to 1
 * (worst): distance as a share of the search radius, load as a share of the
 * rider's own limit, fairness as minutes since their last delivery against
 * {@link IDLE_CAP_MINUTES} (a rider who never delivered has waited longest),
 * acceptance as the share of offers they did not accept (no offers counts as
 * all accepted). The score is the weighted mean, so weights need not sum to
 * one. Ties go to the longest idle, then to the rider id, so the order is
 * stable.
 */
export function rankRiders(
  riders: RankableRider[],
  context: { weights: IDispatchSettings["weights"]; radiusKm: number; now: Date },
): DispatchCandidate[] {
  const { weights, radiusKm, now } = context;
  const total = weights.distance + weights.load + weights.fairness + weights.acceptance;
  const idleMinutes = (rider: RankableRider) =>
    rider.lastDeliveredAt ? Math.max(0, (now.getTime() - rider.lastDeliveredAt.getTime()) / 60_000) : IDLE_CAP_MINUTES;

  return riders
    .map((rider) => {
      const distance = clamp01(rider.distanceKm / radiusKm);
      const load = clamp01(rider.openJobs / Math.max(1, rider.maxJobs));
      const fairness = 1 - clamp01(idleMinutes(rider) / IDLE_CAP_MINUTES);
      const acceptance = rider.offers && rider.offers > 0 ? 1 - clamp01((rider.accepts ?? 0) / rider.offers) : 0;
      const cost =
        weights.distance * distance + weights.load * load + weights.fairness * fairness + weights.acceptance * acceptance;
      const candidate: DispatchCandidate = {
        riderId: rider.riderId,
        score: total > 0 ? Math.round((cost / total) * 1e6) / 1e6 : 0,
        distanceKm: Math.round(rider.distanceKm * 100) / 100,
        openJobs: rider.openJobs,
        ...(rider.stacked ? { stacked: true } : {}),
      };
      // A rider who never delivered has waited longest of all, past the cap.
      return { candidate, idle: rider.lastDeliveredAt ? idleMinutes(rider) : Infinity };
    })
    .sort((a, b) => a.candidate.score - b.candidate.score || (a.idle === b.idle ? 0 : b.idle - a.idle) || a.candidate.riderId.localeCompare(b.candidate.riderId))
    .map((entry) => entry.candidate);
}

// ---------------------------------------------------------------------------
// Stacking
// ---------------------------------------------------------------------------

/** Length of a route that starts at `from` and always drives to the nearest drop still to do. */
export function nearestNeighbourKm(from: LatLng, drops: LatLng[]): number {
  const left = [...drops];
  let here = from;
  let total = 0;
  while (left.length) {
    let best = 0;
    let bestKm = Infinity;
    left.forEach((drop, index) => {
      const km = haversineKm(here, drop);
      if (km < bestKm) {
        best = index;
        bestKm = km;
      }
    });
    total += bestKm;
    here = left.splice(best, 1)[0];
  }
  return total;
}

/**
 * The kilometres a new drop adds to a rider's round from the pickup: the
 * nearest-neighbour route over the carried drops and the new one, less the
 * route over the carried drops alone, times the store's road factor.
 */
export function stackDetourKm(pickup: LatLng, carried: LatLng[], drop: LatLng, roadFactor: number): number {
  const added = nearestNeighbourKm(pickup, [...carried, drop]) - nearestNeighbourKm(pickup, carried);
  return Math.max(0, added) * roadFactor;
}

interface CarriedJob {
  riderId: unknown;
  branchId?: unknown;
  status: string;
  readyAt?: Date;
  createdAt?: Date;
  destination?: { lat?: number; lng?: number };
}

const readyTime = (job: { readyAt?: Date; createdAt?: Date }) => new Date(job.readyAt ?? job.createdAt ?? 0).getTime();

const dropOf = (job: { destination?: { lat?: number; lng?: number } }): LatLng | undefined =>
  typeof job.destination?.lat === "number" && typeof job.destination.lng === "number"
    ? { lat: job.destination.lat, lng: job.destination.lng }
    : undefined;

/**
 * Of the riders already holding jobs, the detour each would add by taking this
 * one too, for those it fits: every job they hold is from this branch and not
 * yet picked up, was ready within `windowMinutes` of this one, they hold fewer
 * than `maxPerRider`, and the detour is under `maxDetourKm`. Riders it does
 * not fit are absent.
 */
export function stackableDetours(params: {
  job: DispatchJobFacts;
  pickup?: LatLng;
  carried: CarriedJob[];
  stacking: IDispatchSettings["stacking"];
  roadFactor: number;
}): Map<string, number> {
  const { job, pickup, stacking } = params;
  const out = new Map<string, number>();
  const drop = dropOf(job);
  if (!job.branchId || !pickup || !drop) return out;

  const byRider = new Map<string, CarriedJob[]>();
  for (const held of params.carried) {
    const key = String(held.riderId);
    byRider.set(key, [...(byRider.get(key) ?? []), held]);
  }
  for (const [riderId, held] of byRider) {
    if (held.length >= stacking.maxPerRider) continue;
    const together = held.every(
      (other) =>
        other.status === DELIVERY_JOB_STATUS.ASSIGNED &&
        String(other.branchId) === String(job.branchId) &&
        Math.abs(readyTime(other) - readyTime(job)) <= stacking.windowMinutes * 60_000,
    );
    if (!together) continue;
    const drops = held.map(dropOf);
    if (drops.some((point) => !point)) continue;
    const detour = stackDetourKm(pickup, drops as LatLng[], drop, params.roadFactor);
    if (detour <= stacking.maxDetourKm) out.set(riderId, detour);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

interface AggregatedRider {
  riderId: unknown;
  distanceM?: number | null;
  openJobs: number;
  maxJobs: number;
  lastDeliveredAt?: Date;
  offers?: number;
  accepts?: number;
}

interface RiderPool {
  readAt: number;
  rows: AggregatedRider[];
  carried?: CarriedJob[];
}

/** What one run keeps of the rider pool so a queue of jobs does not repeat one aggregation per job. */
export interface CandidateCache {
  pickups: Map<string, LatLng | undefined>;
  pools: Map<string, RiderPool>;
}

/** A pool older than this is read again: a rider who went off duty mid-run stops being offered jobs soon after. */
export const CANDIDATE_CACHE_MAX_AGE_MS = 15_000;

export function createCandidateCache(): CandidateCache {
  return { pickups: new Map(), pools: new Map() };
}

/**
 * A rider just took a job: every pooled copy of them counts one more open job
 * and drops out at their limit, so the next job of the run sees the same
 * answer a fresh aggregation would give. With stacking on a rider who now
 * carries changes which pool they belong to, so the pools are read again.
 */
function noteClaimed(cache: CandidateCache, riderId: string, stackingOn: boolean): void {
  if (stackingOn) {
    cache.pools.clear();
    return;
  }
  for (const pool of cache.pools.values()) {
    pool.rows = pool.rows.flatMap((row) => {
      if (String(row.riderId) !== riderId) return [row];
      const openJobs = row.openJobs + 1;
      return openJobs < row.maxJobs ? [{ ...row, openJobs }] : [];
    });
  }
}

/** A claim found the rider unavailable or at their limit: they are not in any pooled answer any more. */
function noteUnavailable(cache: CandidateCache, riderId: string): void {
  for (const pool of cache.pools.values()) pool.rows = pool.rows.filter((row) => String(row.riderId) !== riderId);
}

async function pickupOf(job: DispatchJobFacts, cache?: CandidateCache): Promise<LatLng | undefined> {
  if (!job.branchId) return undefined;
  const key = String(job.branchId);
  if (cache?.pickups.has(key)) return cache.pickups.get(key);
  const branch = await InventoryLocation.findById(job.branchId).select("geo").lean<{ geo?: unknown } | null>();
  const pickup = latLngFromGeoPoint(branch?.geo);
  cache?.pickups.set(key, pickup);
  return pickup;
}

/**
 * The riders `job` could go to, best first, after the hard filters, the score
 * and (when on) stacking. The caller reads `settings` once for a run, and a
 * run passes its `cache` so jobs of one branch, zone and cash kind share one
 * read of the riders (the job's own declines are taken out of that answer in
 * memory).
 */
export async function rankCandidates(
  job: DispatchJobFacts,
  settings: ISettingsData,
  now = new Date(),
  cache?: CandidateCache,
): Promise<DispatchCandidate[]> {
  await connectDB();
  const dispatch = dispatchSettingsOf(settings);
  const pickup = await pickupOf(job, cache);
  const roadFactor = settings.delivery.roadFactor > 0 ? settings.delivery.roadFactor : 1.3;
  const readRows = async () => {
    const pipeline = candidatePipeline({
      job: cache ? { ...job, declines: [] } : job,
      pickup,
      radiusKm: dispatch.searchRadiusKm,
      now,
      defaultMaxJobs: settings.delivery.maxActiveJobsDefault,
      storeCashLimit: settings.delivery.cashLimit ?? 0,
      storeBalanceFloor: settings.riderPay?.wallet?.minimumBalance ?? null,
      profilesCollection: RiderProfile.collection.name,
      walletsCollection: RiderWallet.collection.name,
    });
    return (await (pickup ? RiderPresence : RiderProfile).aggregate(pipeline as unknown as PipelineStage[])) as AggregatedRider[];
  };

  let pool: RiderPool | undefined;
  if (cache) {
    const poolKey = `${job.branchId ? String(job.branchId) : ""}|${job.zoneId ?? ""}|${job.amountDue > 0 ? "cash" : "paid"}`;
    pool = cache.pools.get(poolKey);
    if (!pool || Date.now() - pool.readAt > CANDIDATE_CACHE_MAX_AGE_MS) {
      pool = { readAt: Date.now(), rows: await readRows() };
      cache.pools.set(poolKey, pool);
    }
  }
  const declined = new Set((job.declines ?? []).map((decline) => String(decline.riderId)));
  const rows = pool ? pool.rows.filter((row) => !declined.has(String(row.riderId))) : await readRows();

  let detours = new Map<string, number>();
  if (dispatch.stacking.enabled && rows.some((row) => row.openJobs > 0)) {
    // One read for every carrying rider, not one per rider (and, in a run, one per pool).
    const carrying = rows.filter((row) => row.openJobs > 0);
    let carried = pool?.carried;
    const known = new Set((carried ?? []).map((held) => String(held.riderId)));
    if (!carried || carrying.some((row) => !known.has(String(row.riderId)))) {
      carried = (await DeliveryJob.find({
        riderId: { $in: carrying.map((row) => row.riderId) },
        status: { $in: OPEN_DELIVERY_JOB_STATUSES },
      })
        .select("riderId branchId status readyAt createdAt destination")
        .lean()) as unknown as CarriedJob[];
      if (pool) pool.carried = carried;
    }
    detours = stackableDetours({ job, pickup, carried, stacking: dispatch.stacking, roadFactor });
  }

  const riders: RankableRider[] = [];
  for (const row of rows) {
    const riderId = String(row.riderId);
    const base = {
      riderId,
      openJobs: row.openJobs,
      maxJobs: row.maxJobs,
      offers: row.offers,
      accepts: row.accepts,
      lastDeliveredAt: row.lastDeliveredAt ? new Date(row.lastDeliveredAt) : undefined,
    };
    if (row.openJobs > 0 && dispatch.stacking.enabled) {
      // With stacking on, a rider already carrying only gets a job that rides along.
      const detour = detours.get(riderId);
      if (detour !== undefined) riders.push({ ...base, distanceKm: detour, stacked: true });
    } else {
      riders.push({ ...base, distanceKm: row.distanceM == null ? 0 : (row.distanceM / 1000) * roadFactor });
    }
  }
  return rankRiders(riders, { weights: dispatch.weights, radiusKm: dispatch.searchRadiusKm, now });
}

/** The riders a job could go to, best first, after the hard filters of §4.3. */
export async function candidatesFor(jobId: string): Promise<DispatchCandidate[]> {
  await connectDB();
  const job = await DeliveryJob.findOne({ _id: jobId, status: DELIVERY_JOB_STATUS.UNASSIGNED }).lean<DispatchJobFacts | null>();
  if (!job) return [];
  return rankCandidates(job, await getSettings());
}

// ---------------------------------------------------------------------------
// Atomic claim
// ---------------------------------------------------------------------------

/**
 * Gives the job to the rider if both are still free: a conditional `$inc` on
 * the rider's `openJobs` (under their limit) and a conditional update on the
 * job (still `unassigned`, no live offer to anyone else), inside one
 * transaction where the store has one. A rider increment whose job is gone is
 * compensated, so without a transaction too a race can lose a claim but never
 * push a rider past a limit or give a job to two riders.
 */
export async function claim(jobId: string, riderId: string, options: DispatchClaimOptions = {}): Promise<DispatchClaimResult> {
  await connectDB();
  const defaultMaxJobs = options.defaultMaxJobs ?? (await getSettings()).delivery.maxActiveJobsDefault;
  const profile = await RiderProfile.findOne({ userId: riderId }).select("maxActiveJobs isActive openJobs onDuty locationIds zoneIds documentsPausedAt cashLimit minimumBalance").lean<IRiderProfile | null>();
  if (!profile?.isActive) return { claimed: false, reason: "RIDER_UNAVAILABLE" };
  const max = Math.min(profile.maxActiveJobs || defaultMaxJobs, options.maxJobs ?? Infinity);
  if ((profile.openJobs ?? 0) >= max) return { claimed: false, reason: "RIDER_AT_LIMIT" };
  const now = new Date();

  return runRiderTransaction<DispatchClaimResult>("delivery.claim", async (session) => {
    const automatic = options.source === "offer" || options.source === "auto";
    if (automatic) {
      const settings = await getSettings();
      if (!settings.delivery?.enabled) return { claimed: false, reason: "RIDER_UNAVAILABLE" };
      const jobQuery = DeliveryJob.findOne({ _id: jobId, status: DELIVERY_JOB_STATUS.UNASSIGNED });
      if (session) jobQuery.session(session);
      const pending = await jobQuery.lean<IDeliveryJob | null>();
      if (!pending) return { claimed: false, reason: "JOB_TAKEN" };
      if (!profile.onDuty || profile.documentsPausedAt ||
          (pending.branchId && profile.locationIds?.length && !profile.locationIds.includes(String(pending.branchId))) ||
          (pending.zoneId && profile.zoneIds?.length && !profile.zoneIds.includes(pending.zoneId))) {
        return { claimed: false, reason: "RIDER_UNAVAILABLE" };
      }
      const floor = resolveBalanceFloor(profile.minimumBalance, settings.riderPay?.wallet?.minimumBalance);
      const cashLimit = profile.cashLimit ?? settings.delivery.cashLimit ?? 0;
      if (floor !== null || (pending.amountDue > 0 && cashLimit > 0)) {
        const walletQuery = RiderWallet.findOne({ riderId });
        if (session) walletQuery.session(session);
        const wallet = await walletQuery.lean();
        const cash = wallet?.cashHeld ?? 0;
        if ((floor !== null && (wallet?.earnings ?? 0) - cash < floor - BALANCE_TOLERANCE) ||
            (pending.amountDue > 0 && cashLimit > 0 && cash >= cashLimit)) return { claimed: false, reason: "RIDER_UNAVAILABLE" };
      }
    }
    const rider = await RiderProfile.findOneAndUpdate(
      { userId: riderId, isActive: true, documentsPausedAt: null,
        ...(automatic ? { onDuty: true, locationIds: profile.locationIds, zoneIds: profile.zoneIds, cashLimit: profile.cashLimit, minimumBalance: profile.minimumBalance } : {}),
        maxActiveJobs: profile.maxActiveJobs,
        $or: [{ openJobs: { $exists: false } }, { openJobs: { $lt: max } }] },
      { $inc: { openJobs: 1 } },
      { new: true, session },
    );
    if (!rider) return { claimed: false, reason: "RIDER_AT_LIMIT" };

    const job = await DeliveryJob.findOneAndUpdate(
      {
        _id: jobId,
        status: DELIVERY_JOB_STATUS.UNASSIGNED,
        // No live offer, other than the one this rider is accepting.
        ...(options.source === "offer"
          ? { "offer.riderId": riderId, "offer.expiresAt": { $gt: new Date() } }
          : { $or: [{ offer: { $exists: false } }, { "offer.expiresAt": { $lte: now } }, { "offer.riderId": riderId }] }),
      },
      {
        $set: {
          status: DELIVERY_JOB_STATUS.ASSIGNED,
          riderId,
          assignedAt: now,
          ...(options.assignedBy ? { assignedBy: options.assignedBy } : {}),
        },
        $unset: { offer: "", attention: "" },
        $push: {
          history: historyEvent("assigned", options.assignedBy, options.source && options.source !== "manual" ? options.source : undefined),
        },
      },
      { new: true, session },
    );
    if (!job) {
      await RiderProfile.updateOne({ userId: riderId, openJobs: { $gt: 0 } }, { $inc: { openJobs: -1 } }, { session });
      return { claimed: false, reason: "JOB_TAKEN" };
    }
    return { claimed: true, job: job.toObject() };
  });
}

/** What {@link matchJob} found. */
export type DispatchMatch =
  | { mode: "direct"; candidates: DispatchCandidate[]; assigned: IDeliveryJob | null }
  | { mode: "offer"; candidates: DispatchCandidate[] };

/**
 * Direct mode: the best candidate that can still be claimed gets the job (a
 * lost race for the rider moves on to the next). Offer mode: nothing is
 * assigned; the ranked candidates are returned for the offer lifecycle to work
 * down.
 */
export async function matchJob(job: DispatchJobFacts, settings: ISettingsData, cache?: CandidateCache): Promise<DispatchMatch> {
  const dispatch = dispatchSettingsOf(settings);
  const candidates = await rankCandidates(job, settings, new Date(), cache);
  if (dispatch.mode === "offer") return { mode: "offer", candidates };

  for (const candidate of candidates) {
    const result = await claim(String(job._id), candidate.riderId, {
      source: "auto",
      defaultMaxJobs: settings.delivery.maxActiveJobsDefault,
      ...(candidate.stacked ? { maxJobs: dispatch.stacking.maxPerRider } : {}),
    });
    if (result.claimed) {
      if (cache) noteClaimed(cache, candidate.riderId, dispatch.stacking.enabled);
      return { mode: "direct", candidates, assigned: result.job };
    }
    if (result.reason === "JOB_TAKEN") break;
    if (cache) noteUnavailable(cache, candidate.riderId);
  }
  return { mode: "direct", candidates, assigned: null };
}


// ---------------------------------------------------------------------------
// The queue run
// ---------------------------------------------------------------------------

/** Waiting jobs one run reads at most, per group (with and without a due time). */
const MAX_JOBS_PER_RUN = 2000;
/** A run starts no new job after this long, inside the cron's 60 s. */
const RUN_BUDGET_MS = 35_000;

const QUEUE_FIELDS =
  "orderId subOrderId orderNumber branchId branchName zoneId zoneName destination amountDue readyAt createdAt dueBy priority offer declines attention";

type QueueJob = DispatchJobFacts &
  Pick<IDeliveryJob, "orderId" | "subOrderId"> &
  Partial<Pick<IDeliveryJob, "orderNumber" | "branchName" | "dueBy" | "priority" | "offer" | "attention">>;

/** The jobs of one queue: a branch's, or (no branch) the ones that have none. */
const queueScope = (branchId?: string) => (branchId ? { branchId } : { branchId: { $exists: false } });

/** Queue order (PLAN §4.1): due soonest first, jobs with no due time after them; then high priority; then oldest. */
function compareQueue(a: QueueJob, b: QueueJob): number {
  const due = (job: QueueJob) => (job.dueBy ? new Date(job.dueBy).getTime() : Infinity);
  const high = (job: QueueJob) => (job.priority === "high" ? 0 : 1);
  const age = (job: QueueJob) => new Date(job.createdAt ?? 0).getTime();
  const [dueA, dueB] = [due(a), due(b)];
  return (
    (dueA === dueB ? 0 : dueA < dueB ? -1 : 1) ||
    high(a) - high(b) ||
    age(a) - age(b) ||
    String(a._id).localeCompare(String(b._id))
  );
}

/** The waiting jobs of a queue in queue order, within the run's cap. */
async function readQueue(branchId: string | undefined): Promise<QueueJob[]> {
  const waiting = { ...queueScope(branchId), status: DELIVERY_JOB_STATUS.UNASSIGNED };
  const read = (extra: Record<string, unknown>, sort: Record<string, 1 | -1>) =>
    DeliveryJob.find({ ...waiting, ...extra })
      .select(QUEUE_FIELDS)
      .sort(sort)
      .limit(MAX_JOBS_PER_RUN)
      .lean<QueueJob[]>();
  // A missing `dueBy` sorts first in the database; reading the two groups apart keeps it last.
  const [due, undue] = await Promise.all([
    read({ dueBy: { $exists: true } }, { dueBy: 1, createdAt: 1, _id: 1 }),
    read({ dueBy: { $exists: false } }, { createdAt: 1, _id: 1 }),
  ]);
  return [...due, ...undue].sort(compareQueue);
}

/**
 * Works the dispatch queue for one branch, or (no branch) for the jobs that
 * have none; the caller holds that queue's lease (auto-dispatch.ts). In order
 * of due time, priority and age:
 *
 * - Lapsed offers are closed first (the rider's miss is recorded) so their jobs
 *   are offered again in this same run.
 * - A job whose order was cancelled is cancelled, not offered.
 * - Offer mode: a job with no live offer goes to its best candidate that holds
 *   no other live offer (one at a time per rider), for `offerTimeoutSeconds`;
 *   after `maxOfferRounds` declines or expiries it is flagged `declined_out`
 *   for a dispatcher. A job with no candidate is flagged `no_rider` once it has
 *   waited `escalateAfterMinutes`.
 * - Direct mode: the best candidate that can still be claimed is assigned
 *   (`matchJob`), the dispatchers are told when nobody can take it.
 *
 * Does nothing while delivery is off, or while neither offer mode nor
 * "auto-assign" is on (dispatchers then assign by hand), unless `manual`: a
 * dispatcher's "Run matching now" matches in direct mode either way. `loaded` is the
 * settings the caller already read, for a run that works several queues, and
 * `deadline` (epoch ms) the time by which the run starts no new job, when it
 * shares a budget with other runs.
 */
export async function runDispatch(
  branchId?: string,
  loaded?: ISettingsData,
  options: { deadline?: number; manual?: boolean } = {},
): Promise<DispatchRunSummary> {
  const summary: DispatchRunSummary = {
    branchId,
    jobsConsidered: 0,
    offersMade: 0,
    offersExpired: 0,
    escalated: 0,
    assigned: 0,
    unassignable: 0,
    skipped: false,
  };
  await connectDB();
  const settings = loaded ?? (await getSettings());
  if (!settings.delivery?.enabled) return summary;
  const dispatch = dispatchSettingsOf(settings);
  const offerMode = dispatch.mode === "offer";
  const now = new Date();

  // Offers that lapsed (or were left by a store that switched back to direct)
  // free their jobs for this run.
  summary.offersExpired = (await expireLapsedOffers(queueScope(branchId), now)).length;
  if (!offerMode && !settings.delivery.autoAssign && !options.manual) return summary;

  const deadline = options.deadline ?? Date.now() + RUN_BUDGET_MS;
  // The riders are read once per kind of job, not once per job (PLAN §4.3).
  const cache = createCandidateCache();
  const jobs = await readQueue(branchId);
  const cancelled = await jobsWithCancelledOrders(jobs);
  // A rider holds one live offer at a time: who already has one.
  const busy = new Set<string>();
  if (offerMode) {
    const live = await DeliveryJob.find({ status: DELIVERY_JOB_STATUS.UNASSIGNED, "offer.expiresAt": { $gt: now } })
      .select("offer.riderId")
      .lean<Array<{ offer?: { riderId: unknown } }>>();
    for (const row of live) if (row.offer) busy.add(String(row.offer.riderId));
  }

  const waitedMinutes = (job: QueueJob) => (now.getTime() - new Date(job.readyAt ?? job.createdAt ?? now).getTime()) / 60_000;
  /**
   * Nobody can take the job now: the team is told once, and once it has waited long enough it is flagged.
   * A job already flagged `no_rider` was told about and flagged by an earlier run, so a queue nobody can
   * serve costs the run no write per job.
   */
  const noRider = async (job: QueueJob) => {
    summary.unassignable += 1;
    if (job.attention?.reason === DELIVERY_ATTENTION_REASON.NO_RIDER) return;
    await notifyDispatchersNoRider({ jobId: job._id, orderNumber: job.orderNumber, branchName: job.branchName });
    if (waitedMinutes(job) >= dispatch.escalateAfterMinutes && (await flagAttention(job._id, DELIVERY_ATTENTION_REASON.NO_RIDER, now))) {
      summary.escalated += 1;
    }
  };

  for (const job of jobs) {
    if (Date.now() > deadline) break;
    summary.jobsConsidered += 1;
    try {
      if (cancelled.has(String(job._id))) {
        await cancelUnpickedJob(job);
        continue;
      }
      if (!offerMode) {
        const match = await matchJob(job, settings, cache);
        if (match.mode === "direct" && match.assigned) {
          summary.assigned += 1;
          summary.offersMade += 1;
          await notifyRiderOfJob({ riderId: match.assigned.riderId!, event: "assigned", job: match.assigned });
        } else {
          await noRider(job);
        }
        continue;
      }

      if (job.offer && new Date(job.offer.expiresAt) > now) continue;
      if (job.attention?.reason === DELIVERY_ATTENTION_REASON.DECLINED_OUT) continue;
      const rounds = job.declines?.length ?? 0;
      if (rounds >= dispatch.maxOfferRounds) {
        if (await flagAttention(job._id, DELIVERY_ATTENTION_REASON.DECLINED_OUT, now)) {
          summary.escalated += 1;
          await notifyDispatchersDeclinedOut({ jobId: job._id, orderNumber: job.orderNumber, branchName: job.branchName, rounds });
        }
        continue;
      }
      const match = await matchJob(job, settings, cache);
      const pick = match.candidates.find((candidate) => !busy.has(candidate.riderId));
      if (!pick) {
        await noRider(job);
        continue;
      }
      const offered = await offerJob(job, pick.riderId, { now, round: rounds + 1, timeoutSeconds: dispatch.offerTimeoutSeconds });
      if (!offered) continue;
      busy.add(pick.riderId);
      summary.offersMade += 1;
      await notifyRiderOfOffer({ riderId: pick.riderId, job: offered, expiresAt: new Date(offered.offer!.expiresAt) });
    } catch (error) {
      // One job's trouble must not hold up the rest; the next run tries again.
      console.error("The dispatch engine could not work a job", job._id, error);
    }
  }
  return summary;
}
