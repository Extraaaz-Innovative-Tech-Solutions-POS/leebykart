import "server-only";

import { ORDER_STATUS } from "@/config/app.config";
import { afterResponse } from "@/lib/after-response";
import { isDemoModeEnabled } from "@/lib/demo-mode";
import { connectDB } from "@/lib/db";
import { RiderProfile } from "@/models/rider-profile.model";
import type { ClientSession } from "mongoose";

/**
 * What starts the dispatch engine (Delivery v2 plan §4.1). The work runs after
 * the response (`after()`), so the request that caused it, a store moving an
 * order or a rider tapping Deliver, is never slowed or failed by it, and the
 * 1-minute sweep (GET /api/cron/delivery-dispatch) catches whatever a
 * trigger missed. A trigger never throws.
 *
 * The modules below are imported inside the work, not at the top: jobs.ts calls
 * these triggers, and the work calls jobs.ts back.
 */

export type DispatchTrigger =
  | "job_created"
  | "duty_on"
  | "job_finished"
  | "job_returned"
  | "job_failed"
  | "offer_declined"
  | "offer_expired"
  | "settings_saved";

/**
 * Runs the engine once the response is out: for `branchId` when the event
 * knows its branch, otherwise for every branch with a job waiting. Concurrent
 * runs for one branch are the lease's business (dispatch-lease.ts).
 */
export function triggerDispatch(reason: DispatchTrigger, options: { branchId?: unknown } = {}): void {
  if (isDemoModeEnabled()) return;
  afterResponse(async () => {
    const { runDispatchPass } = await import("./auto-dispatch");
    const summary = await runDispatchPass({ branchId: options.branchId });
    if (summary.ran || summary.assigned) console.info("Dispatch ran", reason, summary);
  });
}

/**
 * A consignment reached Processing: gives every Processing consignment of the
 * order a job at once, in the request that moved it, instead of waiting for the
 * sweep. Does nothing while delivery is off or jobs are created only by hand;
 * a consignment a rider may not carry, or that already has a job, is skipped.
 * Creating a job triggers the engine itself.
 */
export function triggerJobsForOrder(orderId: unknown): void {
  if (isDemoModeEnabled()) return;
  afterResponse(async () => {
    await connectDB();
    const [{ getSettings }, { Order }, { ConflictError }, { createJobForConsignment }] = await Promise.all([
      import("@/models/settings.model"),
      import("@/models/order.model"),
      import("@/lib/api/errors"),
      import("./jobs"),
    ]);
    const settings = await getSettings();
    if (!settings.delivery?.enabled || settings.delivery.createJobs === "manual") return;
    const order = await Order.findById(orderId).select("subOrders.status").lean<{
      subOrders?: Array<{ status?: string } | null>;
    } | null>();
    for (const [index, sub] of (order?.subOrders || []).entries()) {
      if (sub?.status !== ORDER_STATUS.PROCESSING) continue;
      try {
        await createJobForConsignment({ orderId, subOrderIndex: index });
      } catch (error) {
        if (error instanceof ConflictError) continue;
        console.error("Could not create a delivery job for a consignment", String(orderId), index, error);
      }
    }
  });
}

/**
 * A rider's job ended (delivered or returned): one fewer open job on their
 * profile, never below zero (the claim in the dispatch engine adds one). Never
 * throws: a counter that drifts is put right by the engine's claim, a delivery
 * that fails over it is not.
 */
export async function releaseRiderSlot(riderId: unknown, session?: ClientSession): Promise<void> {
  try {
    await connectDB();
    await RiderProfile.updateOne({ userId: riderId, openJobs: { $gt: 0 } }, { $inc: { openJobs: -1 } }, { session });
  } catch (error) {
    if (session) throw error;
    console.error("Could not release a rider's open-job slot", String(riderId), error);
  }
}

/**
 * When a new job is ready and when it is due (PLAN §4.2): `readyAt` is now;
 * `dueBy` is the order's promised time when it has one (no order field carries
 * one yet), else now plus the store's delivery target in minutes when settings
 * name one (`delivery.dispatch.targetMinutes`, else `delivery.targetMinutes`),
 * else unset, and the queue then orders the job by age.
 */
export function jobTiming(
  order: { promisedAt?: unknown } | null | undefined,
  settings: { delivery?: unknown },
  now: Date = new Date(),
): { readyAt: Date; dueBy?: Date } {
  const promised = order?.promisedAt ? new Date(order.promisedAt as string | number | Date) : null;
  if (promised && !Number.isNaN(promised.getTime())) return { readyAt: now, dueBy: promised };
  const delivery = (settings.delivery ?? {}) as { targetMinutes?: unknown; dispatch?: { targetMinutes?: unknown } };
  const minutes = Number(delivery.dispatch?.targetMinutes ?? delivery.targetMinutes);
  return minutes > 0 ? { readyAt: now, dueBy: new Date(now.getTime() + minutes * 60_000) } : { readyAt: now };
}
