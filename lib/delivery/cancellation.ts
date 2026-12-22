import { ORDER_STATUS } from "@/config/app.config";
import { ConflictError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import {
  DeliveryJob,
  DELIVERY_JOB_STATUS,
  OPEN_DELIVERY_JOB_STATUSES,
  type IDeliveryJob,
} from "@/models/delivery-job.model";
import { runRiderTransaction } from "@/lib/db-transaction";
import { Order } from "@/models/order.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { historyEvent } from "./history";
import { notifyRiderOfJob } from "./notify";
import { releaseConsignmentBooking } from "@/lib/shipping/consignment-booking";

/**
 * A job follows its consignment. When the order, or just this consignment, is
 * cancelled the parcel is not going anywhere, and what happens to the job
 * depends on where the parcel is:
 *
 * - Nobody has picked it up (`unassigned`, `assigned`): the job is cancelled
 *   outright, and an assigned rider is told it is off their list.
 * - A rider has it (`picked_up`, `failed_attempt`): the job stays open, so the
 *   parcel is not lost track of. The rider is told once, cannot deliver it,
 *   record an attempt or resend its code, and may return it at once without
 *   waiting out the attempt limit (jobs.ts `returnJob`).
 *
 * Cancellation happens in the order code, which knows nothing of jobs, so the
 * job catches up three ways: the dispatch sweep (`reconcileCancelledConsignments`),
 * and each step a rider or dispatcher takes on a job, which looks first.
 */

/** A job nobody has picked up yet. */
const NOT_PICKED_UP: string[] = [DELIVERY_JOB_STATUS.UNASSIGNED, DELIVERY_JOB_STATUS.ASSIGNED];

type JobRef = Pick<IDeliveryJob, "orderId" | "subOrderId">;

interface OrderStatusRow {
  _id?: unknown;
  status?: string;
  subOrders?: Array<{ _id?: unknown; status?: string }>;
}

const ORDER_FIELDS = "status subOrders._id subOrders.status";

/**
 * Whether the order, or this consignment of it, is cancelled. A consignment
 * is found by its own id, not its position: the id is its identity.
 */
export function consignmentCancelled(order: OrderStatusRow | null | undefined, subOrderId: unknown): boolean {
  if (!order) return false;
  if (order.status === ORDER_STATUS.CANCELLED) return true;
  const sub = order.subOrders?.find((candidate) => String(candidate._id) === String(subOrderId));
  return sub?.status === ORDER_STATUS.CANCELLED;
}

export async function isConsignmentCancelled(job: JobRef): Promise<boolean> {
  await connectDB();
  const order = await Order.findById(job.orderId).select(ORDER_FIELDS).lean<OrderStatusRow | null>();
  return consignmentCancelled(order, job.subOrderId);
}

export function orderCancelledError(): ConflictError {
  return new ConflictError("This order was cancelled, so there is nothing to deliver.", {
    reason: "ORDER_CANCELLED",
  });
}

/** Refuses a step on a job whose order was cancelled (`ORDER_CANCELLED`). */
export async function assertConsignmentNotCancelled(job: JobRef): Promise<void> {
  if (await isConsignmentCancelled(job)) throw orderCancelledError();
}

/**
 * Cancels a job nobody has picked up, and tells its rider (if it has one)
 * unless `notifyRider` is off, as when the rider is the one just asking. True
 * when this call did it: the job may have moved on in the meantime.
 */
export async function cancelUnpickedJob(
  job: Pick<IDeliveryJob, "_id">,
  options: { notifyRider?: boolean } = {},
): Promise<boolean> {
  // The job closes and, when a rider held it, their open-job count comes down
  // (never below zero) in one transaction. A job still waiting has no rider;
  // a live offer on it goes with it.
  const cancelled = await runRiderTransaction("delivery.cancel-unpicked", async (session) => {
    const closed = await DeliveryJob.findOneAndUpdate(
      { _id: job._id, status: { $in: NOT_PICKED_UP } },
      {
        $set: { status: DELIVERY_JOB_STATUS.CANCELLED, cancelledAt: new Date(), active: false },
        $unset: { offer: "" },
        $push: { history: historyEvent("cancelled", undefined, "order_cancelled") },
      },
      { new: true, session },
    );
    if (closed?.riderId) {
      await RiderProfile.updateOne({ userId: closed.riderId, openJobs: { $gt: 0 } }, { $inc: { openJobs: -1 } }, { session });
    }
    if (closed) await releaseConsignmentBooking({ orderId: closed.orderId, subOrderId: closed.subOrderId, owner: `rider:${closed._id}`, session });
    return closed;
  });
  if (!cancelled) return false;
  if (options.notifyRider !== false && cancelled.riderId) {
    await notifyRiderOfJob({ riderId: cancelled.riderId, event: "cancelled", job: cancelled });
  }
  return true;
}

/** Cancels an unpicked job whose order was cancelled. True when it did. */
export async function cancelUnpickedJobIfOrderCancelled(
  job: JobRef & Pick<IDeliveryJob, "_id">,
  options: { notifyRider?: boolean } = {},
): Promise<boolean> {
  if (!(await isConsignmentCancelled(job))) return false;
  return cancelUnpickedJob(job, options);
}

/**
 * Of these jobs, the ids whose consignment is cancelled: one read of their
 * orders, for the sweep and the board.
 */
export async function jobsWithCancelledOrders(
  jobs: ReadonlyArray<JobRef & Pick<IDeliveryJob, "_id">>,
): Promise<Set<string>> {
  if (jobs.length === 0) return new Set();
  await connectDB();
  const orders = await Order.find({ _id: { $in: [...new Set(jobs.map((job) => String(job.orderId)))] } })
    .select(ORDER_FIELDS)
    .lean<OrderStatusRow[]>();
  const byId = new Map(orders.map((order) => [String(order._id), order]));
  return new Set(
    jobs
      .filter((job) => consignmentCancelled(byId.get(String(job.orderId)), job.subOrderId))
      .map((job) => String(job._id)),
  );
}

/**
 * The cancellation half of the dispatch sweep: cancels the unpicked jobs of
 * cancelled consignments, and reminds the rider holding a cancelled order's
 * parcel to bring it back (once: the notification is deduplicated per job).
 * Runs whether or not delivery is switched on, so switching it off never
 * leaves a cancelled order's job on someone's list. `carrying` counts the open
 * jobs still in a rider's hands whose order was cancelled.
 */
export async function reconcileCancelledConsignments(
  limit = 500,
): Promise<{ cancelled: number; carrying: number }> {
  await connectDB();
  const jobs = await DeliveryJob.find({ status: { $in: OPEN_DELIVERY_JOB_STATUSES } })
    .select("orderId subOrderId status riderId orderNumber branchName")
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean<Array<IDeliveryJob>>();

  const cancelledIds = await jobsWithCancelledOrders(jobs);
  let cancelled = 0;
  let carrying = 0;
  for (const job of jobs) {
    if (!cancelledIds.has(String(job._id))) continue;
    try {
      if (NOT_PICKED_UP.includes(job.status)) {
        if (await cancelUnpickedJob(job)) cancelled += 1;
      } else {
        carrying += 1;
        if (job.riderId) await notifyRiderOfJob({ riderId: job.riderId, event: "order_cancelled", job });
      }
    } catch (error) {
      // One job's trouble must not hold up the rest; the next run tries again.
      console.error("The dispatch sweep could not settle a cancelled order's job", job._id, error);
    }
  }
  return { cancelled, carrying };
}
