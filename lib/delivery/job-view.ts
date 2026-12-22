import { connectDB } from "@/lib/db";
import { getSettings } from "@/models/settings.model";
import { Order } from "@/models/order.model";
import { InventoryLocation } from "@/models/inventory-location.model";
import {
  DELIVERY_JOB_STATUS,
  OPEN_DELIVERY_JOB_STATUSES,
  type DeliveryJobStatus,
  type IDeliveryJob,
} from "@/models/delivery-job.model";
import { consignmentCancelled } from "./cancellation";
import { allowedJobActions, resendsInLastHour, type JobAction } from "./job-actions";
import type { JobChat } from "@/contracts/mobile/rider/v1/jobs";
import { riderJobChat } from "./chat";
import type { ChatOrderRow } from "./chat-state";
import { calculateRiderPay, resolveRiderPayPlan, type RiderPayBreakdown } from "./pay-engine";

/**
 * What the Rider app is shown for one job (module spec §5, §12): the
 * customer's contact and full address only while the job is open, the area
 * and order number afterwards — enforced here, once, rather than in every
 * route that reads a job.
 */
export interface RiderJobItem {
  name: string;
  sku?: string;
  quantity: number;
}

export interface RiderJobCustomer {
  name?: string;
  phone?: string;
  area?: string;
  fullAddress?: string;
  /** The customer is registered, so change can go into their store wallet (false for a guest). */
  canTakeChange?: boolean;
}

export interface RiderJobAttempt {
  at: string;
  reason: IDeliveryJob["attempts"][number]["reason"];
  note?: string;
  retryAt?: string;
}

export interface RiderJobBranch {
  id: string;
  name: string;
  lat?: number;
  lng?: number;
}

export interface RiderJobView {
  id: string;
  orderNumber?: string;
  status: DeliveryJobStatus;
  /** The order was cancelled: on an open job, do not deliver it; bring the parcel back. */
  orderCancelled: boolean;
  branchName?: string;
  branch?: RiderJobBranch;
  zone?: string;
  destination: { lat?: number; lng?: number; addressText?: string };
  distanceKm?: number;
  amountDue: number;
  currency: string;
  /** Cash is collected at the door. */
  cashOnDelivery: boolean;
  /** The customer's code is needed to deliver. */
  otpRequired: boolean;
  /** The steps allowed now (`allowedJobActions`). */
  actions: JobAction[];
  cashCollected?: number;
  expectedPay?: RiderPayBreakdown;
  /** `book` (which finance ledger this posted to) is internal and left out. */
  pay?: { amount: number; currency: string; planId?: string; planVersion?: string; breakdown: RiderPayBreakdown };
  items: RiderJobItem[];
  customer: RiderJobCustomer;
  attempts: RiderJobAttempt[];
  attemptLimit: number;
  otpResendCount: number;
  proof?: { recipientName?: string; note?: string; hasPhoto?: boolean };
  timeline: Array<{ at: string; event: string; note?: string }>;
  createdAt: string;
  assignedAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  returnedAt?: string;
  /** The chat with the customer (chat.ts); left out while the store has rider chat off. */
  chat?: JobChat;
}

/** The events a rider is shown on a job's timeline (JOB_EVENTS in the contract). */
const RIDER_VISIBLE_EVENTS = new Set([
  "created",
  "assigned",
  "unassigned",
  "picked_up",
  "attempt_failed",
  "delivered",
  "returned",
  "return_received",
  "cancelled",
  "distance_corrected",
  "destination_moved",
]);

/**
 * A job's story, oldest first, from its history; for a job from before the
 * history was kept, from the times it carries. Who did each thing is left out.
 */
export function jobTimeline(job: IDeliveryJob): Array<{ at: string; event: string; note?: string }> {
  const iso = (value: unknown) => new Date(value as string | number | Date).toISOString();
  if (job.history?.length) {
    return job.history
      .filter((entry) => RIDER_VISIBLE_EVENTS.has(entry.event))
      .map((entry) => ({
        at: iso(entry.at),
        event: entry.event,
        // A reason a dispatcher wrote is theirs to keep; a failed attempt's reason is the rider's own.
        ...(entry.event === "attempt_failed" && entry.note ? { note: entry.note } : {}),
      }));
  }
  const rows: Array<{ at: string; event: string; note?: string }> = [{ at: iso(job.createdAt), event: "created" }];
  if (job.assignedAt) rows.push({ at: iso(job.assignedAt), event: "assigned" });
  if (job.pickedUpAt) rows.push({ at: iso(job.pickedUpAt), event: "picked_up" });
  for (const attempt of job.attempts || []) {
    rows.push({ at: iso(attempt.at), event: "attempt_failed", note: attempt.reason });
  }
  if (job.deliveredAt) rows.push({ at: iso(job.deliveredAt), event: "delivered" });
  if (job.returnedAt) rows.push({ at: iso(job.returnedAt), event: "returned" });
  if (job.returnReceivedAt) rows.push({ at: iso(job.returnReceivedAt), event: "return_received" });
  if (job.cancelledAt) rows.push({ at: iso(job.cancelledAt), event: "cancelled" });
  return rows.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * What a run of views shares, so a list of jobs from one branch reads the
 * branch once: pass the same context to each `buildRiderJobView`.
 */
export interface JobViewContext {
  branches: Map<string, Promise<RiderJobBranch | undefined>>;
}

export const newJobViewContext = (): JobViewContext => ({ branches: new Map() });

/** A branch's name and map point (`InventoryLocation.geo` is GeoJSON, longitude first). */
function readBranch(branchId: string, fallbackName: string | undefined): Promise<RiderJobBranch | undefined> {
  return InventoryLocation.findById(branchId)
    .select("name geo")
    .lean<{ name?: string; geo?: { coordinates?: number[] } } | null>()
    .then((location) => {
      const [lng, lat] = location?.geo?.coordinates ?? [];
      const name = location?.name || fallbackName;
      if (!name) return undefined;
      const point =
        typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)
          ? { lat, lng }
          : {};
      return { id: branchId, name, ...point };
    })
    .catch(() => (fallbackName ? { id: branchId, name: fallbackName } : undefined));
}

export async function buildRiderJobView(
  job: IDeliveryJob,
  payPlanId?: string | null,
  context: JobViewContext = newJobViewContext(),
): Promise<RiderJobView> {
  await connectDB();
  const order = await Order.findById(job.orderId)
    .select("orderNumber status shippingAddress subOrders customerId")
    .lean();
  const sub = order?.subOrders?.[job.subOrderIndex];
  const isOpen = OPEN_DELIVERY_JOB_STATUSES.includes(job.status);

  const settings = await getSettings();
  let expectedPay: RiderPayBreakdown | undefined;
  if (job.status === DELIVERY_JOB_STATUS.ASSIGNED || isOpen) {
    const plan = resolveRiderPayPlan(settings.riderPay.plans, payPlanId);
    if (plan) {
      expectedPay = calculateRiderPay(plan, {
        distanceKm: job.distanceKm,
        deliveryCharge: sub?.shippingCost || 0,
        currency: job.currency,
      });
    }
  }

  const address = order?.shippingAddress;
  const customer: RiderJobCustomer = isOpen
    ? {
        name: address?.fullName || [address?.firstName, address?.lastName].filter(Boolean).join(" ") || undefined,
        phone: settings.delivery.riderSeesCustomerPhone ? address?.phone || undefined : undefined,
        area: address?.city || undefined,
        canTakeChange: Boolean(order?.customerId),
        fullAddress: [address?.street, address?.apartment, address?.city, address?.state, address?.country]
          .filter(Boolean)
          .join(", "),
      }
    : { area: address?.city || undefined };

  const orderCancelled = consignmentCancelled(order, job.subOrderId);
  const chat = await riderJobChat(job, {
    order: order as unknown as ChatOrderRow | null,
    enabled: settings.delivery?.riderChat !== false,
  });
  const branchKey = job.branchId ? String(job.branchId) : undefined;
  let branchRead = branchKey ? context.branches.get(branchKey) : undefined;
  if (branchKey && !branchRead) {
    branchRead = readBranch(branchKey, job.branchName);
    context.branches.set(branchKey, branchRead);
  }
  const branch = await branchRead;

  return {
    id: String(job._id),
    orderNumber: job.orderNumber,
    status: job.status,
    orderCancelled,
    branchName: job.branchName,
    ...(branch ? { branch } : {}),
    ...(job.zoneName ? { zone: job.zoneName } : {}),
    destination: { lat: job.destination?.lat, lng: job.destination?.lng, addressText: job.destination?.addressText },
    distanceKm: job.distanceKm,
    amountDue: job.amountDue,
    currency: job.currency,
    cashOnDelivery: job.amountDue > 0,
    // The same rule `deliverJob` applies, absent a dispatcher's override.
    otpRequired: settings.delivery.otpRequiredFor === "all" || job.amountDue > 0,
    actions: allowedJobActions({
      status: job.status,
      attempts: (job.attempts || []).length,
      attemptLimit: job.attemptLimit,
      orderCancelled,
      resendsLastHour: resendsInLastHour(job.history),
    }),
    cashCollected: job.cashCollected,
    expectedPay,
    pay: job.pay
      ? {
          amount: job.pay.amount,
          currency: job.pay.currency,
          planId: job.pay.planId,
          planVersion: job.pay.planVersion,
          // The stored breakdown has no `total` of its own (module spec "Past
          // pay never changes" — `amount` IS that total, already clamped).
          breakdown: { ...job.pay.breakdown, total: job.pay.amount },
        }
      : undefined,
    items: (sub?.items || []).map((item: { name: string; sku?: string; quantity?: number }) => ({
      name: item.name,
      sku: item.sku,
      quantity: item.quantity ?? 1,
    })),
    customer,
    attempts: (job.attempts || []).map((attempt) => ({
      at: new Date(attempt.at).toISOString(),
      reason: attempt.reason,
      note: attempt.note,
      retryAt: attempt.retryAt ? new Date(attempt.retryAt).toISOString() : undefined,
    })),
    attemptLimit: job.attemptLimit,
    otpResendCount: job.otpResendCount || 0,
    proof: job.proof
      ? {
          recipientName: job.proof.recipientName,
          note: job.proof.note,
          hasPhoto: Boolean(job.proof.photoAt),
        }
      : undefined,
    timeline: jobTimeline(job),
    createdAt: new Date(job.createdAt).toISOString(),
    assignedAt: job.assignedAt ? new Date(job.assignedAt).toISOString() : undefined,
    pickedUpAt: job.pickedUpAt ? new Date(job.pickedUpAt).toISOString() : undefined,
    deliveredAt: job.deliveredAt ? new Date(job.deliveredAt).toISOString() : undefined,
    returnedAt: job.returnedAt ? new Date(job.returnedAt).toISOString() : undefined,
    ...(chat ? { chat } : {}),
  };
}
