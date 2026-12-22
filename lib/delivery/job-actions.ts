import { DELIVERY_JOB_STATUS, type DeliveryJobStatus } from "@/models/delivery-job.model";
import { OTP_MAX_RESENDS_PER_HOUR } from "./otp";

/**
 * The steps a job allows right now (module spec §4, Figure 2), worked out once
 * from the store's rules and sent with the job (`Job.actions`), so the Rider
 * app offers exactly these and keeps no copy of them.
 *
 * This is the offer, not the law: each step still checks itself when it is
 * taken (an order the store cannot ship yet, a code that is locked), and what
 * it refuses wins over this list.
 */
export type JobAction = "pickup" | "deliver" | "fail" | "return" | "resend_otp";

export interface JobActionFacts {
  status: DeliveryJobStatus;
  /** Failed attempts so far, and how many the store allows before the parcel goes back. */
  attempts: number;
  attemptLimit: number;
  /** The order, or this consignment of it, was cancelled. */
  orderCancelled: boolean;
  /** Codes sent for this job in the last hour. */
  resendsLastHour: number;
}

export function allowedJobActions(facts: JobActionFacts): JobAction[] {
  const { status } = facts;
  // A job nobody has picked up is cancelled with its order; until the sweep or
  // the next touch does it, there is nothing to pick up.
  if (status === DELIVERY_JOB_STATUS.ASSIGNED) return facts.orderCancelled ? [] : ["pickup"];
  if (status !== DELIVERY_JOB_STATUS.PICKED_UP && status !== DELIVERY_JOB_STATUS.FAILED_ATTEMPT) return [];

  const actions: JobAction[] = [];
  const attemptsLeft = facts.attempts < facts.attemptLimit;
  if (!facts.orderCancelled) {
    actions.push("deliver");
    if (attemptsLeft) actions.push("fail");
    if (facts.resendsLastHour < OTP_MAX_RESENDS_PER_HOUR) actions.push("resend_otp");
  }
  // The parcel comes back when its attempts ran out, or its order is gone.
  if (facts.orderCancelled || (status === DELIVERY_JOB_STATUS.FAILED_ATTEMPT && !attemptsLeft)) {
    actions.push("return");
  }
  return actions;
}

/** Codes sent in the last hour, from a job's history. */
export function resendsInLastHour(
  history: ReadonlyArray<{ event: string; at: Date | string }> | undefined,
  now: Date = new Date(),
): number {
  const since = now.getTime() - 60 * 60 * 1000;
  return (history ?? []).filter(
    (entry) => entry.event === "otp_resent" && new Date(entry.at).getTime() > since,
  ).length;
}
