import { openOtp } from "@/lib/delivery/otp";
import {
  DeliveryJob,
  DELIVERY_JOB_STATUS,
  type IDeliveryJob,
} from "@/models/delivery-job.model";
import { getSettings, type ISettings } from "@/models/settings.model";
import { User } from "@/models/user.model";

/**
 * What the shopper sees of the store's own rider (module spec §5, §12): the
 * "Rider on the way" step with the rider's first name and the delivery code,
 * and what became of the parcel after. Never the rider's phone number or
 * surname, never where the rider is before pickup, and the code only to the
 * person it was sent to, only while the parcel is out and the store asks for
 * it. The order page, guest tracking and the shopper app all read it here, so
 * they cannot disagree about what is safe to show.
 *
 * A step only appears from pickup: that a job was made, or assigned, is the
 * store's business and may change before the parcel leaves.
 */
export const DELIVERY_STEPS = ["ON_THE_WAY", "ATTEMPT_FAILED", "DELIVERED", "RETURNED"] as const;
export type DeliveryStep = (typeof DELIVERY_STEPS)[number];

export interface OrderDeliveryView {
  step: DeliveryStep;
  /** The rider's first name. */
  riderFirstName?: string;
  /** The delivery code, while the parcel is out and a code is needed. */
  code?: string;
  /** Attempts made so far, and how many before the parcel goes back. */
  attempt?: number;
  attemptLimit?: number;
  /** When the rider said they would try again. */
  retryAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
}

const STEP_OF: Partial<Record<string, DeliveryStep>> = {
  [DELIVERY_JOB_STATUS.PICKED_UP]: "ON_THE_WAY",
  [DELIVERY_JOB_STATUS.FAILED_ATTEMPT]: "ATTEMPT_FAILED",
  [DELIVERY_JOB_STATUS.DELIVERED]: "DELIVERED",
  [DELIVERY_JOB_STATUS.RETURNED]: "RETURNED",
};

const iso = (value: unknown) => (value ? new Date(value as string | number | Date).toISOString() : undefined);
const firstName = (name?: string | null) => (name ?? "").trim().split(/\s+/)[0] || undefined;

type JobRow = Pick<
  IDeliveryJob,
  "subOrderId" | "status" | "riderId" | "attempts" | "attemptLimit" | "pickedUpAt" | "deliveredAt" | "amountDue" | "otpCipher"
>;

/**
 * The delivery view of each consignment of an order that has one, by the
 * consignment's own id. `showCode` is true only for the order's own customer
 * (and a guest who found it with its number and contact), never for staff.
 */
export async function loadOrderDeliveryViews(params: {
  orderId: unknown;
  showCode: boolean;
  settings?: ISettings;
}): Promise<Map<string, OrderDeliveryView>> {
  const jobs = await DeliveryJob.find({
    orderId: params.orderId,
    status: { $in: Object.values(DELIVERY_JOB_STATUS) },
  })
    .select(
      `subOrderId status riderId attempts attemptLimit pickedUpAt deliveredAt amountDue${params.showCode ? " +otpCipher" : ""}`,
    )
    .sort({ createdAt: 1, _id: 1 })
    .lean<JobRow[]>();
  const views = new Map<string, OrderDeliveryView>();
  if (jobs.length === 0) return views;

  const settings = params.settings ?? (await getSettings());
  const riders = await User.find({ _id: { $in: jobs.flatMap((job) => (job.riderId ? [job.riderId] : [])) } })
    .select("name")
    .lean<Array<{ _id: unknown; name?: string }>>();
  const nameOf = new Map(riders.map((rider) => [String(rider._id), rider.name]));

  for (const job of jobs) {
    const step = STEP_OF[job.status];
    // A new dispatch supersedes its returned predecessor, even before pickup.
    if (!step) { views.delete(String(job.subOrderId)); continue; }
    const out = step === "ON_THE_WAY" || step === "ATTEMPT_FAILED";
    const needsCode = settings.delivery?.otpRequiredFor === "all" || job.amountDue > 0;
    const code = params.showCode && out && needsCode ? openOtp(job.otpCipher) : null;
    const lastAttempt = job.attempts?.[job.attempts.length - 1];
    views.set(String(job.subOrderId), {
      step,
      riderFirstName: job.riderId ? firstName(nameOf.get(String(job.riderId))) : undefined,
      ...(code ? { code } : {}),
      ...(job.attempts?.length ? { attempt: job.attempts.length, attemptLimit: job.attemptLimit } : {}),
      ...(step === "ATTEMPT_FAILED" && lastAttempt?.retryAt ? { retryAt: iso(lastAttempt.retryAt) } : {}),
      ...(job.pickedUpAt ? { pickedUpAt: iso(job.pickedUpAt) } : {}),
      ...(job.deliveredAt ? { deliveredAt: iso(job.deliveredAt) } : {}),
    });
  }
  return views;
}

/**
 * The one delivery an order-level screen shows: a parcel still out first (the
 * live one), then a delivered one, then a returned one. Null when no
 * consignment has reached the rider yet.
 */
export function primaryDelivery(views: ReadonlyMap<string, OrderDeliveryView>): OrderDeliveryView | null {
  const all = [...views.values()];
  for (const step of ["ON_THE_WAY", "ATTEMPT_FAILED", "DELIVERED", "RETURNED"] as const) {
    const hit = all.find((view) => view.step === step);
    if (hit) return hit;
  }
  return null;
}
