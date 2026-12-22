import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { runRiderTransaction } from "@/lib/db-transaction";
import { getSettings, type ISettingsData } from "@/models/settings.model";
import { RiderProfile, type IRiderProfile } from "@/models/rider-profile.model";
import {
  DeliveryJob,
  DELIVERY_JOB_STATUS,
  OPEN_DELIVERY_JOB_STATUSES,
  type IDeliveryJob,
} from "@/models/delivery-job.model";
import { getRiderWallet } from "./wallet";
import { claim, matchJob } from "./dispatch-engine";
import { resolveBalanceFloor, walletStanding } from "./top-ups";
import { notifyDispatchersNoRider, notifyRiderOfJob } from "./notify";
import { cancelUnpickedJobIfOrderCancelled, jobsWithCancelledOrders, orderCancelledError } from "./cancellation";
import { historyEvent } from "./history";
import { assertDeliveryOn } from "./switch";

/**
 * Who can take a job, and assignment itself (module spec §4). Every rule but
 * "on duty" applies to manual assignment too — duty and the wallet floor are
 * softened to a warning there, never for auto-assign.
 *
 * A rider is eligible when they work at the job's branch (or have no branch
 * limit), cover its delivery zone (or have no zone limit), hold fewer open
 * jobs than their limit, are under their cash limit for a cash job, and have
 * no expired document they need for work. A store with no branches or zones
 * configured sees every active rider as eligible.
 *
 * This is the one-rider check behind a dispatcher's manual assignment. Which
 * riders auto-assign considers, and in what order, is the dispatch engine's
 * (`dispatch-engine.ts`): its hard filters run as one aggregation, and every
 * assignment goes through its atomic `claim`.
 */
export type RiderIneligibleReason =
  | "WRONG_BRANCH"
  | "WRONG_ZONE"
  | "AT_JOB_LIMIT"
  | "AT_CASH_LIMIT"
  | "DOCUMENT_EXPIRED";

interface EligibilityResult {
  eligible: boolean;
  reason?: RiderIneligibleReason;
  openJobs: number;
}

async function riderEligibility(
  profile: Pick<IRiderProfile, "userId" | "locationIds" | "maxActiveJobs" | "cashLimit"> &
    Partial<Pick<IRiderProfile, "zoneIds" | "documentsPausedAt" | "openJobs">>,
  job: Pick<IDeliveryJob, "branchId" | "amountDue"> & Partial<Pick<IDeliveryJob, "zoneId">>,
  settings: ISettingsData,
): Promise<EligibilityResult> {
  // Kept by every assign and finish path, so no count of the rider's jobs.
  const openJobs = profile.openJobs ?? 0;

  if (profile.documentsPausedAt) return { eligible: false, reason: "DOCUMENT_EXPIRED", openJobs };
  if (job.branchId && profile.locationIds?.length && !profile.locationIds.includes(String(job.branchId))) {
    return { eligible: false, reason: "WRONG_BRANCH", openJobs };
  }
  if (job.zoneId && profile.zoneIds?.length && !profile.zoneIds.includes(job.zoneId)) {
    return { eligible: false, reason: "WRONG_ZONE", openJobs };
  }
  const maxActive = profile.maxActiveJobs || settings.delivery.maxActiveJobsDefault;
  if (openJobs >= maxActive) return { eligible: false, reason: "AT_JOB_LIMIT", openJobs };

  if (job.amountDue > 0) {
    const cashLimit = profile.cashLimit ?? settings.delivery.cashLimit;
    if (cashLimit > 0) {
      const wallet = await getRiderWallet(profile.userId);
      if (wallet.cashHeld >= cashLimit) return { eligible: false, reason: "AT_CASH_LIMIT", openJobs };
    }
  }
  return { eligible: true, openJobs };
}

export type AssignWarning = "RIDER_OFF_DUTY" | "RIDER_BELOW_FLOOR";

/** Whether a rider's balance is under the floor that pauses their offers (their own, else the store's). */
async function riderBelowFloor(profile: Pick<IRiderProfile, "userId" | "minimumBalance">, settings: ISettingsData): Promise<boolean> {
  const floor = resolveBalanceFloor(profile.minimumBalance, settings.riderPay?.wallet?.minimumBalance);
  if (floor === null) return false;
  const wallet = await getRiderWallet(profile.userId);
  return walletStanding({ earnings: wallet.earnings, cashHeld: wallet.cashHeld, currency: wallet.currency || settings.general?.defaultCurrency || "USD", floor }).jobsPaused;
}

/**
 * Hands a job to a rider by hand. A rider who is off duty or under the wallet
 * floor can be given it: the answer names those as `warnings` (and the first
 * as `warning`) for the dispatcher to see.
 */
export async function assignJob(
  jobId: unknown,
  riderId: unknown,
  assignedBy: unknown,
): Promise<{ job: IDeliveryJob; warning?: AssignWarning; warnings: AssignWarning[] }> {
  await connectDB();
  const settings = await getSettings();
  assertDeliveryOn(settings);
  const job = await DeliveryJob.findOne({ _id: jobId, status: DELIVERY_JOB_STATUS.UNASSIGNED }).lean();
  if (!job) throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });
  // Its order may have been cancelled since the board was drawn.
  if (await cancelUnpickedJobIfOrderCancelled(job)) throw orderCancelledError();

  const profile = await RiderProfile.findOne({ userId: riderId, isActive: true }).lean();
  if (!profile) throw new ValidationError({ riderId: ["Not an active rider."] });

  const result = await riderEligibility(profile, job, settings);
  if (!result.eligible) {
    throw new ConflictError("This rider cannot take this job.", { reason: result.reason });
  }

  const claimed = await claim(String(job._id), String(profile.userId), {
    assignedBy,
    source: "manual",
    defaultMaxJobs: settings.delivery.maxActiveJobsDefault,
  });
  if (!claimed.claimed) {
    if (claimed.reason === "RIDER_AT_LIMIT") {
      throw new ConflictError("This rider cannot take this job.", { reason: "AT_JOB_LIMIT" });
    }
    if (claimed.reason === "RIDER_UNAVAILABLE") throw new ValidationError({ riderId: ["Not an active rider."] });
    throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });
  }
  await notifyRiderOfJob({ riderId: profile.userId, event: "assigned", job: claimed.job });
  const warnings: AssignWarning[] = [];
  if (!profile.onDuty) warnings.push("RIDER_OFF_DUTY");
  if (await riderBelowFloor(profile, settings)) warnings.push("RIDER_BELOW_FLOOR");
  return { job: claimed.job, warning: warnings[0], warnings };
}

export async function unassignJob(jobId: unknown): Promise<IDeliveryJob> {
  await connectDB();
  // The rider it is taken from, read first: unassigning clears it.
  const before = await DeliveryJob.findOne({ _id: jobId, status: DELIVERY_JOB_STATUS.ASSIGNED })
    .select("riderId")
    .lean();
  // The job goes back to the board and the rider's count comes down together.
  const updated = before
    ? await runRiderTransaction("delivery.unassign", async (session) => {
        const job = await DeliveryJob.findOneAndUpdate(
          { _id: jobId, status: DELIVERY_JOB_STATUS.ASSIGNED, riderId: before.riderId },
          {
            $set: { status: DELIVERY_JOB_STATUS.UNASSIGNED },
            $unset: { riderId: "", assignedAt: "", assignedBy: "" },
            $push: { history: historyEvent("unassigned") },
          },
          { new: true, session },
        );
        if (job) {
          await RiderProfile.updateOne({ userId: before.riderId, openJobs: { $gt: 0 } }, { $inc: { openJobs: -1 } }, { session });
        }
        return job;
      })
    : null;
  if (!updated) {
    throw new ConflictError("Only an assigned, not-yet-picked-up job can be unassigned.", {
      reason: "NOT_UNASSIGNABLE",
    });
  }
  if (before?.riderId) {
    await notifyRiderOfJob({ riderId: before.riderId, event: "unassigned", job: updated });
  }
  return updated.toObject();
}

/**
 * Gives a waiting job to the best rider the dispatch engine ranks (hard
 * filters, then the weighted score; see `dispatch-engine.ts`), through its
 * atomic claim. Nothing while delivery is switched off. In offer mode nothing
 * is assigned here: the ranked riders are the offer lifecycle's to work down.
 */
export async function autoAssignJob(jobId: unknown): Promise<IDeliveryJob | null> {
  await connectDB();
  const settings = await getSettings();
  if (!settings.delivery?.enabled) return null;
  const job = await DeliveryJob.findOne({ _id: jobId, status: DELIVERY_JOB_STATUS.UNASSIGNED }).lean();
  if (!job) return null;
  if (await cancelUnpickedJobIfOrderCancelled(job)) return null;

  const match = await matchJob(job, settings);
  if (match.mode === "offer") return null;
  if (match.assigned) {
    await notifyRiderOfJob({ riderId: match.assigned.riderId!, event: "assigned", job: match.assigned });
    return match.assigned;
  }
  // The job stays on the board; the people who run dispatch are told once.
  await notifyDispatchersNoRider({ jobId: job._id, orderNumber: job.orderNumber, branchName: job.branchName });
  return null;
}

/** A job as the board lists it: `orderCancelled` marks an open job whose order was cancelled. */
export type DispatchBoardJob = IDeliveryJob & { orderCancelled: boolean };

/**
 * The board's jobs, newest first. `status` is one status, a comma-separated
 * list of them, or "open" for every job not yet finished; anything that names
 * no known status is ignored rather than matching nothing.
 */
export async function listDispatchBoard(filter: {
  status?: string;
  branchId?: unknown;
  riderId?: unknown;
  /** A delivery zone's id, or "none" for jobs that fell in no zone. */
  zoneId?: string;
  orderId?: unknown;
}): Promise<DispatchBoardJob[]> {
  await connectDB();
  const query: Record<string, unknown> = {};
  const known = new Set<string>(Object.values(DELIVERY_JOB_STATUS));
  const statuses =
    filter.status === "open"
      ? OPEN_DELIVERY_JOB_STATUSES
      : (filter.status ?? "").split(",").filter((status) => known.has(status));
  if (statuses.length) query.status = { $in: statuses };
  if (filter.branchId) query.branchId = filter.branchId;
  if (filter.riderId) query.riderId = filter.riderId;
  if (filter.orderId) query.orderId = filter.orderId;
  if (filter.zoneId === "none") query.zoneId = { $exists: false };
  else if (filter.zoneId) query.zoneId = filter.zoneId;
  const jobs = (await DeliveryJob.find(query).sort({ createdAt: -1 }).limit(200).lean()) as unknown as IDeliveryJob[];
  // Only an open job can still be carrying a cancelled order's parcel.
  const open = jobs.filter((job) => OPEN_DELIVERY_JOB_STATUSES.includes(job.status));
  const cancelled = await jobsWithCancelledOrders(open);
  return jobs.map((job) => ({ ...job, orderCancelled: cancelled.has(String(job._id)) }));
}

export async function getJobOr404(jobId: unknown): Promise<IDeliveryJob> {
  await connectDB();
  const job = await DeliveryJob.findById(jobId).lean();
  if (!job) throw new NotFoundError("Job");
  return job as unknown as IDeliveryJob;
}
