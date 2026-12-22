/** The fields of a board job that say why it waits. */
export interface ReasonJob {
  status: string;
  orderCancelled?: boolean;
  attention?: { reason: string; since: string };
  offer?: { riderId: string; expiresAt: string };
  offerRiderName?: string;
  declines?: unknown[];
  dueBy?: string;
}

export interface ReasonContext {
  now: number;
  searchRadiusKm: number;
  /** Runs match jobs on their own: offer mode, or direct mode with auto-assign on. */
  automatic: boolean;
}

/**
 * One line saying why a job has not been taken, in the words a dispatcher
 * acts on ("no rider in 8 km", "declined by 5", "late by 12 min"); null when
 * the job is not waiting.
 */
export function waitingReason(job: ReasonJob, context: ReasonContext): string | null {
  if (job.status === "failed_attempt") return "Delivery attempt failed";
  if (job.status !== "unassigned") return null;
  if (job.orderCancelled) return "Order cancelled";
  const declined = job.declines?.length ?? 0;
  switch (job.attention?.reason) {
    case "declined_out":
      return `Declined by ${declined}`;
    case "no_rider":
      return `No rider in ${context.searchRadiusKm} km`;
    case "late":
      return lateBy(job.dueBy, context.now) ?? "Late";
    case "failed_attempt":
      return "Delivery attempt failed";
    case "order_cancelled":
      return "Order cancelled";
  }
  if (job.offer) {
    const left = Math.max(0, Math.round((new Date(job.offer.expiresAt).getTime() - context.now) / 1000));
    return `Offered to ${job.offerRiderName ?? "a rider"}, ${left}s left`;
  }
  const late = lateBy(job.dueBy, context.now);
  if (late) return late;
  if (declined > 0) return `Declined by ${declined}, next rider soon`;
  return context.automatic ? "Waiting for the next matching run" : "Waiting for a dispatcher: assign it or run matching";
}

function lateBy(dueBy: string | undefined, now: number): string | null {
  if (!dueBy) return null;
  const minutes = Math.floor((now - new Date(dueBy).getTime()) / 60_000);
  return minutes > 0 ? `Late by ${minutes} min` : null;
}
