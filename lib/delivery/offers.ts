import { ConflictError, NotFoundError } from "@/lib/api/errors";
import type { JobOffer } from "@/contracts/mobile/rider/v1/offers";
import { connectDB } from "@/lib/db";
import { runRiderTransaction } from "@/lib/db-transaction";
import {
  DeliveryJob,
  DELIVERY_DECLINE_REASON,
  DELIVERY_JOB_STATUS,
  type DeliveryAttentionReason,
  type DeliveryDeclineReason,
  type IDeliveryJob,
} from "@/models/delivery-job.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { cancelUnpickedJobIfOrderCancelled, orderCancelledError } from "./cancellation";
import { historyEvent } from "./history";
import { buildRiderJobView } from "./job-view";
import { triggerDispatch } from "./dispatch-triggers";
import { audit, createSystemAuditContext } from "@/lib/audit";

/**
 * The offer lifecycle (Delivery v2, PLAN §4.1): a waiting job is offered to one
 * rider at a time. The rider accepts (the dispatch engine's atomic claim gives
 * them the job), declines, or lets the offer lapse; a declined or lapsed offer
 * is recorded in the job's `declines`, so the engine does not offer it to that
 * rider again, and the job goes to the next candidate until `maxOfferRounds`.
 *
 * Every step is a conditional write on the job, so two requests (a late accept
 * and the sweep, a double tap) settle it once. The rider's acceptance stats
 * (`stats.offers/accepts/declines/expiries`) move in the same transaction as
 * the job where the store has one. The counters are lifetime totals.
 */

/** The offer is gone: it lapsed, was withdrawn, or went to another rider. */
export class OfferGoneError extends Error {
  constructor() {
    super("This offer has expired.");
    this.name = "OfferGoneError";
  }
}

type StatField = "offers" | "accepts" | "declines" | "expiries";

const bump = (field: StatField) => ({ $inc: { [`stats.${field}`]: 1 } });

/** One offer step in the audit log, on the rider's Activity tab. The rider acts when they answer; the system offers and lets offers lapse. */
async function auditOffer(
  action: "OFFER_OFFERED" | "OFFER_ACCEPTED" | "OFFER_DECLINED" | "OFFER_EXPIRED",
  job: Pick<IDeliveryJob, "_id"> & Partial<Pick<IDeliveryJob, "orderNumber">>,
  riderId: unknown,
  byRider: boolean,
): Promise<void> {
  const rider = String(riderId);
  await audit(byRider ? { userId: rider, userRole: "rider" } : createSystemAuditContext(), {
    action,
    resource: "deliveryJob",
    resourceId: String(job._id),
    resourceName: job.orderNumber,
    subjectUserId: rider,
  });
}

/** A job as the offer steps read it. */
export type OfferableJob = Pick<IDeliveryJob, "_id"> & Partial<Pick<IDeliveryJob, "branchId" | "orderNumber" | "branchName">>;

/**
 * Offers a waiting job (with no offer on it) to `riderId` for
 * `timeoutSeconds`. The job's `attention` flag is cleared. Null when the job
 * has changed since it was read (taken, offered by another run).
 */
export async function offerJob(
  job: OfferableJob,
  riderId: string,
  options: { now: Date; round: number; timeoutSeconds: number },
): Promise<IDeliveryJob | null> {
  await connectDB();
  const { now } = options;
  const offered = await runRiderTransaction("delivery.offer", async (session) => {
    const offered = await DeliveryJob.findOneAndUpdate(
      { _id: job._id, status: DELIVERY_JOB_STATUS.UNASSIGNED, offer: { $exists: false } },
      {
        $set: {
          offer: {
            riderId,
            offeredAt: now,
            expiresAt: new Date(now.getTime() + options.timeoutSeconds * 1000),
            round: options.round,
          },
        },
        $unset: { attention: "" },
        $push: { history: historyEvent("offered", riderId, `round ${options.round}`) },
      },
      { new: true, session },
    );
    if (!offered) return null;
    await RiderProfile.updateOne({ userId: riderId }, bump("offers"), { session });
    return offered.toObject() as IDeliveryJob;
  });
  if (offered) await auditOffer("OFFER_OFFERED", offered, riderId, false);
  return offered;
}

/**
 * Closes the offer `riderId` holds on a job as declined or expired: the job
 * goes back to waiting with the rider in its `declines`, and their stats move.
 * An expiry only closes an offer that has lapsed. Null when the offer is
 * already gone, so a repeat does nothing.
 */
export async function closeOffer(
  jobId: unknown,
  riderId: unknown,
  reason: DeliveryDeclineReason,
  options: { now: Date; note?: string },
): Promise<IDeliveryJob | null> {
  await connectDB();
  const expired = reason === DELIVERY_DECLINE_REASON.EXPIRED;
  const closed = await runRiderTransaction("delivery.offer-close", async (session) => {
    const closed = await DeliveryJob.findOneAndUpdate(
      {
        _id: jobId,
        status: DELIVERY_JOB_STATUS.UNASSIGNED,
        "offer.riderId": riderId,
        ...(expired ? { "offer.expiresAt": { $lte: options.now } } : {}),
      },
      {
        $unset: { offer: "" },
        $push: {
          declines: { riderId, at: options.now, reason },
          history: historyEvent(expired ? "offer_expired" : "offer_declined", riderId, options.note),
        },
      },
      { new: true, session },
    );
    if (!closed) return null;
    await RiderProfile.updateOne({ userId: riderId }, bump(expired ? "expiries" : "declines"), { session });
    return closed.toObject() as IDeliveryJob;
  });
  if (closed) await auditOffer(expired ? "OFFER_EXPIRED" : "OFFER_DECLINED", closed, riderId, !expired);
  return closed;
}

/**
 * The rider declines their offer. Answers as done whenever there is nothing
 * left to decline (already declined, expired and swept, taken), so a retry is
 * safe. A decline of an offer that had already lapsed counts as an expiry.
 * The engine is triggered for the job's branch to find the next rider.
 */
export async function declineOffer(jobId: string, riderId: string, reason?: string): Promise<void> {
  await connectDB();
  const now = new Date();
  const job = await DeliveryJob.findOne({ _id: jobId, status: DELIVERY_JOB_STATUS.UNASSIGNED, "offer.riderId": riderId })
    .select("offer branchId")
    .lean<Pick<IDeliveryJob, "offer" | "branchId"> | null>();
  if (!job?.offer) return;
  const lapsed = new Date(job.offer.expiresAt) <= now;
  const closed = await closeOffer(
    jobId,
    riderId,
    lapsed ? DELIVERY_DECLINE_REASON.EXPIRED : DELIVERY_DECLINE_REASON.DECLINED,
    { now, note: reason?.trim() || undefined },
  );
  if (closed) triggerDispatch(lapsed ? "offer_expired" : "offer_declined", { branchId: job.branchId });
}

/**
 * The rider accepts their offer: the dispatch engine's atomic claim gives them
 * the job (their limit still holds). A job already theirs from an earlier
 * accept is returned as it is; an offer that lapsed, was withdrawn or is
 * another rider's throws {@link OfferGoneError}.
 */
export async function acceptOffer(jobId: string, riderId: string): Promise<IDeliveryJob> {
  await connectDB();
  const now = new Date();
  const job = await DeliveryJob.findById(jobId).lean<IDeliveryJob | null>();
  if (!job) throw new NotFoundError("Offer");
  if (job.status === DELIVERY_JOB_STATUS.ASSIGNED && String(job.riderId) === riderId) return job;
  const live = job.status === DELIVERY_JOB_STATUS.UNASSIGNED && job.offer && String(job.offer.riderId) === riderId;
  if (!live || new Date(job.offer!.expiresAt) <= now) throw new OfferGoneError();
  if (await cancelUnpickedJobIfOrderCancelled(job)) throw orderCancelledError();

  // The engine imports this module, so it is read when needed.
  const { claim } = await import("./dispatch-engine");
  const result = await claim(String(job._id), riderId, { source: "offer" });
  if (!result.claimed) {
    if (result.reason === "RIDER_AT_LIMIT") {
      throw new ConflictError("You cannot take another job right now.", { reason: "AT_JOB_LIMIT" });
    }
    throw new OfferGoneError();
  }
  await RiderProfile.updateOne({ userId: riderId }, bump("accepts"));
  await auditOffer("OFFER_ACCEPTED", result.job, riderId, true);
  return result.job;
}

/**
 * Flags a waiting job for a dispatcher with `reason`. True when this call set
 * it, false when the job already carries that reason or is no longer waiting,
 * so a caller tells the team once.
 */
export async function flagAttention(jobId: unknown, reason: DeliveryAttentionReason, now: Date): Promise<boolean> {
  await connectDB();
  const flagged = await DeliveryJob.findOneAndUpdate(
    { _id: jobId, status: DELIVERY_JOB_STATUS.UNASSIGNED, "attention.reason": { $ne: reason } },
    { $set: { attention: { reason, since: now } }, $push: { history: historyEvent("attention", undefined, reason) } },
  );
  return Boolean(flagged);
}

/** The offers open to the rider now, soonest to lapse first. */
export async function listOpenOffers(riderId: string, now = new Date()): Promise<IDeliveryJob[]> {
  await connectDB();
  return (await DeliveryJob.find({
    status: DELIVERY_JOB_STATUS.UNASSIGNED,
    "offer.riderId": riderId,
    "offer.expiresAt": { $gt: now },
  })
    .sort({ "offer.expiresAt": 1 })
    .limit(10)
    .lean()) as unknown as IDeliveryJob[];
}

/**
 * An offer as the Rider app shows it: where from, where to (the customer's
 * area and pin, never their address), the distance, the cash to collect, and
 * the rider's expected pay.
 */
export async function buildJobOffer(job: IDeliveryJob, payPlanId?: string | null): Promise<JobOffer> {
  const view = await buildRiderJobView(job, payPlanId);
  return {
    jobId: String(job._id),
    expiresAt: new Date(job.offer!.expiresAt).toISOString(),
    pickup: {
      ...(view.branch?.name ? { name: view.branch.name } : {}),
      ...(typeof view.branch?.lat === "number" ? { lat: view.branch.lat, lng: view.branch.lng } : {}),
    },
    drop: {
      ...(view.customer.area || view.zone ? { area: view.customer.area || view.zone } : {}),
      ...(typeof job.destination?.lat === "number" && typeof job.destination.lng === "number"
        ? { lat: job.destination.lat, lng: job.destination.lng }
        : {}),
    },
    ...(typeof job.distanceKm === "number" ? { distanceKm: job.distanceKm } : {}),
    amountDue: job.amountDue,
    currency: job.currency,
    ...(view.expectedPay
      ? { pay: { amount: view.expectedPay.total, currency: job.currency, breakdown: view.expectedPay } }
      : {}),
  };
}
