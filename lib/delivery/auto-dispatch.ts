import { ConflictError } from "@/lib/api/errors";
import { withRequestScope } from "@/lib/api/request-scope";
import { ORDER_STATUS } from "@/config/app.config";
import { connectDB } from "@/lib/db";
import { DeliveryJob, DELIVERY_JOB_STATUS } from "@/models/delivery-job.model";
import { Order } from "@/models/order.model";
import { getSettings } from "@/models/settings.model";
import { isConsignmentRiderEligible } from "./custody";
import { runDispatch } from "./dispatch-engine";
import { GLOBAL_LEASE_KEY, readSweepCursor, withDispatchLease, writeSweepCursor } from "./dispatch-lease";
import { createJobForConsignment } from "./jobs";

/** A consignment ready for a store rider that has no delivery job yet. */
export interface ReadyConsignment {
  orderId: string;
  orderNumber?: string;
  subOrderIndex: number;
  vendorId: string;
  status: string;
}

type ScannedOrder = {
  _id: unknown;
  orderNumber?: string;
  subOrders?: Array<{ _id?: unknown; status?: string; vendorId?: unknown } | null>;
};

const READY_STATUSES = [ORDER_STATUS.PENDING, ORDER_STATUS.PROCESSING] as const;

/**
 * The consignments among `orders` that are in one of `statuses`, have no job
 * and may be carried by a store rider (custody.ts).
 */
async function readyConsignmentsOf(orders: ScannedOrder[], statuses: readonly string[]): Promise<ReadyConsignment[]> {
  if (orders.length === 0) return [];
  const jobbedSubOrderIds = new Set(
    (
      await DeliveryJob.find({ orderId: { $in: orders.map((order) => order._id) }, $or: [
        { status: { $in: ["unassigned", "assigned", "picked_up", "failed_attempt"] } },
        { status: "returned", returnReceivedAt: { $exists: false } },
      ] })
        .select("subOrderId")
        .lean()
    ).map((job) => String(job.subOrderId)),
  );

  const candidates: ReadyConsignment[] = [];
  for (const order of orders) {
    for (const [index, sub] of (order.subOrders || []).entries()) {
      if (!sub || jobbedSubOrderIds.has(String(sub._id))) continue;
      const status = String(sub.status || "");
      if (!statuses.includes(status)) continue;
      if (!(await isConsignmentRiderEligible(order as never, sub as never))) continue;
      candidates.push({
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        subOrderIndex: index,
        vendorId: String(sub.vendorId),
        status,
      });
    }
  }
  return candidates;
}

/**
 * Consignments ready to dispatch (pending or processing) that a store rider
 * may carry (custody.ts) and that have no job yet: what a dispatcher creates a
 * job from on the board. Scans the oldest `orderLimit` candidate orders, so the
 * oldest wait least. (The sweep does not use this: it pages through all of them.)
 */
export async function listReadyConsignments(orderLimit = 100): Promise<ReadyConsignment[]> {
  await connectDB();
  const orders = await Order.find({ "subOrders.status": { $in: READY_STATUSES } })
    .select("orderNumber subOrders digitalOnly createdAt")
    .sort({ createdAt: 1 })
    .limit(orderLimit)
    .lean();
  return readyConsignmentsOf(orders as ScannedOrder[], READY_STATUSES);
}

/** How many orders one sweep batch reads. */
const SWEEP_BATCH = 100;
/** A sweep starts no new work after this long, inside the cron's 60 s. */
// With the dispatch pass after it (35 s), the cron stays inside its 60 s.
const SWEEP_BUDGET_MS = 20_000;

/**
 * One batch of the sweep: the next `limit` orders after `afterId` (oldest id
 * first) that hold a Processing consignment, and the Processing consignments
 * among them a store rider may carry and that have no job. `lastId` is the last
 * order read; `exhausted` means no order is left after it.
 */
async function scanProcessingBatch(
  afterId: string | undefined,
  limit: number,
): Promise<{ consignments: ReadyConsignment[]; lastId?: string; exhausted: boolean }> {
  const orders = (await Order.find({
    "subOrders.status": ORDER_STATUS.PROCESSING,
    ...(afterId ? { _id: { $gt: afterId } } : {}),
  })
    .select("orderNumber subOrders digitalOnly")
    .sort({ _id: 1 })
    .limit(limit)
    .lean()) as ScannedOrder[];
  return {
    consignments: await readyConsignmentsOf(orders, [ORDER_STATUS.PROCESSING]),
    lastId: orders.length ? String(orders[orders.length - 1]._id) : undefined,
    exhausted: orders.length < limit,
  };
}

/**
 * The safety sweep's job creation (GET /api/cron/delivery-dispatch): a job for
 * every consignment that is in Processing and a store rider may carry, that the
 * request which moved it (`triggerJobsForOrder`) did not already give one.
 * Pending consignments wait for the store to start on them. Does nothing while
 * delivery is switched off or jobs are created only by hand.
 *
 * It pages through the orders in id order and remembers where it stopped, so a
 * run that ran out of time resumes after the last order it read, and a run that
 * reached the end starts again from the oldest: there is no cap on how many
 * orders are looked at, and orders a rider may not carry (they stay Processing
 * with a carrier) cannot hold the queue back. A consignment that changed between
 * the scan and the write (taken by a carrier, already given a job) is skipped,
 * not an error.
 */
export async function createJobsForReadyConsignments(): Promise<{
  skipped?: "delivery_off" | "manual_only";
  created: number;
  failed: number;
}> {
  await connectDB();
  const settings = await getSettings();
  if (!settings.delivery?.enabled) return { skipped: "delivery_off", created: 0, failed: 0 };
  // "Create jobs: only by hand" (Settings → Delivery): a dispatcher sends each
  // consignment to a rider, and the sweep leaves them alone.
  if (settings.delivery.createJobs === "manual") return { skipped: "manual_only", created: 0, failed: 0 };

  const deadline = Date.now() + SWEEP_BUDGET_MS;
  let created = 0;
  let failed = 0;
  let cursor = await readSweepCursor();
  let finished = false;
  while (!finished && Date.now() < deadline) {
    const batch = await scanProcessingBatch(cursor, SWEEP_BATCH);
    for (const consignment of batch.consignments) {
      try {
        await createJobForConsignment({ orderId: consignment.orderId, subOrderIndex: consignment.subOrderIndex });
        created += 1;
      } catch (error) {
        if (error instanceof ConflictError) continue;
        failed += 1;
        console.error("The dispatch sweep could not create a job", consignment.orderId, consignment.subOrderIndex, error);
      }
    }
    if (batch.exhausted) {
      cursor = undefined;
      finished = true;
    } else {
      cursor = batch.lastId;
    }
  }
  await writeSweepCursor(cursor);
  return { created, failed };
}

/** All the branches of one pass share this long, inside the cron's 60 s (the sweep before it has its own). */
export const DISPATCH_PASS_BUDGET_MS = 35_000;

export interface DispatchPassSummary {
  skipped?: "delivery_off";
  /** Branches (or `global`) whose queue was worked. */
  ran: number;
  /** Branches left to another run that held the lease. */
  leased: number;
  assigned: number;
  unassignable: number;
}

/** The lease keys of the queues that have a job waiting: a branch id each, and `global` for jobs with no branch. */
async function keysWithWaitingJobs(): Promise<string[]> {
  const waiting = { status: DELIVERY_JOB_STATUS.UNASSIGNED };
  const [branchIds, branchless] = await Promise.all([
    DeliveryJob.distinct("branchId", waiting),
    DeliveryJob.exists({ ...waiting, branchId: { $exists: false } }),
  ]);
  const keys = branchIds.filter(Boolean).map(String);
  if (branchless) keys.push(GLOBAL_LEASE_KEY);
  return keys;
}

/**
 * Works the dispatch queue: the engine for one branch (a trigger that knows
 * which), or for every branch with a job waiting (the sweep, and triggers that
 * do not know: a rider going on duty, a setting saved). Each branch is worked
 * under its own lease, so two runs never work one branch together; the one that
 * loses leaves, and the winner reads the queue after the loser's trigger fired.
 * Settings are read once, here, and the pass runs in a request scope, so the
 * notifications a run sends (which read the settings document themselves) share
 * that one read instead of hydrating it again each.
 *
 * One time budget is shared by every branch the pass works, each taking an equal
 * share of what is left, so a pass over several branches stays inside the cron's
 * 60 s and a busy branch cannot starve the others.
 *
 * The engine (dispatch-engine.ts) is the one path: per the store dispatch mode it
 * offers each waiting job to a rider or assigns it outright. `manual` is a
 * dispatcher's "Run matching now", which assigns in direct mode with
 * auto-assign off too.
 */
export function runDispatchPass(options: { branchId?: unknown; manual?: boolean } = {}): Promise<DispatchPassSummary> {
  return withRequestScope(async () => {
    await connectDB();
    const settings = await getSettings();
    const summary: DispatchPassSummary = { ran: 0, leased: 0, assigned: 0, unassignable: 0 };
    if (!settings.delivery?.enabled) return { ...summary, skipped: "delivery_off" };

    const keys = options.branchId ? [String(options.branchId)] : await keysWithWaitingJobs();
    const passDeadline = Date.now() + DISPATCH_PASS_BUDGET_MS;
    for (const [index, key] of keys.entries()) {
      const branchId = key === GLOBAL_LEASE_KEY ? undefined : key;
      const share = Math.max(0, passDeadline - Date.now()) / (keys.length - index);
      const leased = await withDispatchLease(key, async () => {
        return runDispatch(branchId, settings, { deadline: Date.now() + share, manual: options.manual });
      });
      if (leased.skipped) {
        summary.leased += 1;
        continue;
      }
      summary.ran += 1;
      summary.assigned += leased.result?.assigned ?? 0;
      summary.unassignable += leased.result?.unassignable ?? 0;
    }
    return summary;
  });
}
