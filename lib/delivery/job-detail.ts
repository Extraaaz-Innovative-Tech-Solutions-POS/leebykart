import { connectDB } from "@/lib/db";
import { DeliveryJob, type IDeliveryJob } from "@/models/delivery-job.model";
import { Order } from "@/models/order.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { User } from "@/models/user.model";
import { NotFoundError } from "@/lib/api/errors";
import { consignmentCancelled } from "./cancellation";
import { jobChatTranscript, type AdminJobChat } from "./chat";

/**
 * A job as a dispatcher sees it (module spec §12, the order page's delivery
 * panel and the board's job view): who has it and where they are, the
 * consignment and where it goes, what happened and who did it, and the proof.
 * Everything a dispatcher may see; the delivery code and the proof photo's
 * storage key are never in it (the photo is opened through its own route).
 */
export interface DispatchJobDetail {
  id: string;
  orderId: string;
  orderNumber?: string;
  status: string;
  orderCancelled: boolean;
  branchName?: string;
  zone?: string;
  rider: { id: string; name?: string; email?: string; phone?: string; onDuty: boolean } | null;
  consignment: {
    status?: string;
    items: Array<{ name: string; sku?: string; quantity: number }>;
    shippingCost: number;
    subtotal: number;
  };
  customer: { name?: string; phone?: string; address?: string };
  destination: { lat?: number; lng?: number; source?: string };
  distanceKm?: number;
  distanceSource?: string;
  amountDue: number;
  cashCollected?: number;
  currency: string;
  attempts: Array<{ at: string; reason: string; note?: string; retryAt?: string }>;
  attemptLimit: number;
  proof: {
    recipientName?: string;
    note?: string;
    hasPhoto: boolean;
    otpOverride?: { reason: string; by?: string; at?: string };
  };
  pay?: { amount: number; currency: string };
  returnReceivedAt?: string;
  timeline: Array<{ at: string; event: string; by?: string; note?: string }>;
  /** What the rider(s) and the customer wrote to each other, read-only, oldest chat first (lib/delivery/chat.ts). */
  chats: AdminJobChat[];
  createdAt: string;
}

/** The parts of an order a dispatcher's job view reads. */
interface OrderForJob {
  status?: string;
  shippingAddress?: {
    fullName?: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    street?: string;
    apartment?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
  };
  subOrders?: Array<{
    _id: unknown;
    status?: string;
    shippingCost?: number;
    subtotal?: number;
    items?: Array<{ name: string; sku?: string; quantity?: number }>;
  }>;
}
interface PersonForJob {
  name?: string;
  email?: string;
  phone?: string;
}

const iso = (value: unknown) => (value ? new Date(value as string | number | Date).toISOString() : undefined);

export async function getDispatchJobDetail(jobId: unknown): Promise<DispatchJobDetail> {
  await connectDB();
  const job = await DeliveryJob.findById(jobId).select("+proof.photoKey").lean<(IDeliveryJob & { proof?: { photoKey?: string } }) | null>();
  if (!job) throw new NotFoundError("Job");

  const [order, riderUser, riderProfile, chats] = await Promise.all([
    Order.findById(job.orderId).select("status shippingAddress subOrders").lean<OrderForJob | null>(),
    job.riderId ? User.findById(job.riderId).select("name email phone").lean<PersonForJob | null>() : null,
    job.riderId ? RiderProfile.findOne({ userId: job.riderId }).select("onDuty").lean<{ onDuty?: boolean } | null>() : null,
    jobChatTranscript(String(job._id)),
  ]);

  const sub = order?.subOrders?.find((candidate: { _id: unknown }) => String(candidate._id) === String(job.subOrderId));
  const address = order?.shippingAddress;

  // Names for the people who acted on the job.
  const actorIds = [...new Set([...(job.history ?? []).map((entry) => entry.by).filter(Boolean), job.proof?.otpOverride?.by].filter(Boolean).map(String))];
  const actors = actorIds.length
    ? await User.find({ _id: { $in: actorIds } }).select("name").lean<Array<{ _id: unknown; name?: string }>>()
    : [];
  const nameOf = new Map(actors.map((actor) => [String(actor._id), actor.name]));

  return {
    id: String(job._id),
    orderId: String(job.orderId),
    orderNumber: job.orderNumber,
    status: job.status,
    orderCancelled: consignmentCancelled(order, job.subOrderId),
    branchName: job.branchName,
    zone: job.zoneName,
    rider: job.riderId
      ? {
          id: String(job.riderId),
          name: riderUser?.name,
          email: riderUser?.email,
          phone: riderUser?.phone,
          onDuty: Boolean(riderProfile?.onDuty),
        }
      : null,
    consignment: {
      status: sub?.status,
      items: (sub?.items ?? []).map((item: { name: string; sku?: string; quantity?: number }) => ({
        name: item.name,
        sku: item.sku,
        quantity: item.quantity ?? 1,
      })),
      shippingCost: sub?.shippingCost ?? 0,
      subtotal: sub?.subtotal ?? 0,
    },
    customer: {
      name: address?.fullName || [address?.firstName, address?.lastName].filter(Boolean).join(" ") || undefined,
      phone: address?.phone || undefined,
      address: [address?.street, address?.apartment, address?.city, address?.state, address?.postalCode, address?.country]
        .filter(Boolean)
        .join(", "),
    },
    destination: { lat: job.destination?.lat, lng: job.destination?.lng, source: job.destination?.source },
    distanceKm: job.distanceKm,
    distanceSource: job.distanceSource,
    amountDue: job.amountDue,
    cashCollected: job.cashCollected,
    currency: job.currency,
    attempts: (job.attempts ?? []).map((attempt) => ({
      at: iso(attempt.at)!,
      reason: attempt.reason,
      note: attempt.note,
      retryAt: iso(attempt.retryAt),
    })),
    attemptLimit: job.attemptLimit,
    proof: {
      recipientName: job.proof?.recipientName,
      note: job.proof?.note,
      hasPhoto: Boolean(job.proof?.photoKey),
      ...(job.proof?.otpOverride
        ? {
            otpOverride: {
              reason: job.proof.otpOverride.reason,
              by: nameOf.get(String(job.proof.otpOverride.by)),
              at: iso(job.proof.otpOverride.at),
            },
          }
        : {}),
    },
    ...(job.pay ? { pay: { amount: job.pay.amount, currency: job.pay.currency } } : {}),
    returnReceivedAt: iso(job.returnReceivedAt),
    timeline: (job.history ?? []).map((entry) => ({
      at: iso(entry.at)!,
      event: entry.event,
      ...(entry.by ? { by: nameOf.get(String(entry.by)) } : {}),
      ...(entry.note ? { note: entry.note } : {}),
    })),
    chats,
    createdAt: iso(job.createdAt)!,
  };
}
