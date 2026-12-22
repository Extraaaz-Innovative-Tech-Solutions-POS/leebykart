import { connectDB } from "@/lib/db";
import { DeliveryJob, DELIVERY_DECLINE_REASON, DELIVERY_JOB_STATUS, type IDeliveryJob } from "@/models/delivery-job.model";
import { triggerDispatch } from "./dispatch-triggers";
import { closeOffer } from "./offers";

/** Offers one sweep closes at most; the next run takes the rest. */
const EXPIRY_BATCH = 500;

/**
 * Closes the offers that have lapsed (`offer.expiresAt` passed) among the
 * waiting jobs matching `scope`, recording each rider's miss: the job goes back
 * to waiting with the rider in its `declines`. An offer a rider answered a
 * moment ago is left alone (the close is conditional), so this never undoes an
 * accept. Returns the branch of each job whose offer it closed.
 */
export async function expireLapsedOffers(
  scope: Record<string, unknown>,
  now: Date,
): Promise<Array<IDeliveryJob["branchId"] | undefined>> {
  await connectDB();
  const lapsed = await DeliveryJob.find({
    ...scope,
    status: DELIVERY_JOB_STATUS.UNASSIGNED,
    "offer.expiresAt": { $lte: now },
  })
    .select("offer branchId")
    .limit(EXPIRY_BATCH)
    .lean<Array<Pick<IDeliveryJob, "_id" | "offer" | "branchId">>>();

  const closedBranches: Array<IDeliveryJob["branchId"] | undefined> = [];
  for (const job of lapsed) {
    if (!job.offer) continue;
    try {
      if (await closeOffer(job._id, job.offer.riderId, DELIVERY_DECLINE_REASON.EXPIRED, { now })) {
        closedBranches.push(job.branchId);
      }
    } catch (error) {
      // One job's trouble must not hold up the rest; the next sweep tries again.
      console.error("The offer sweep could not close an offer", job._id, error);
    }
  }
  return closedBranches;
}

/**
 * The offer sweep (the offers' half of the 1-minute safety sweep): expires every
 * lapsed offer, then triggers the engine once per branch that had one, which
 * offers those jobs to their next candidate. The engine also expires the lapsed
 * offers of its own branch at the start of each run, so the cron's dispatch
 * pass covers this too; this is the entry for a caller that wants the expiry
 * on its own.
 */
export async function sweepOffers(now = new Date()): Promise<{ expired: number }> {
  const branches = await expireLapsedOffers({}, now);
  const seen = new Set<string>();
  for (const branchId of branches) {
    const key = branchId ? String(branchId) : "";
    if (seen.has(key)) continue;
    seen.add(key);
    triggerDispatch("offer_expired", { branchId });
  }
  return { expired: branches.length };
}
