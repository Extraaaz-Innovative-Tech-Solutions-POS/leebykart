import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { audit, type AuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { returnConsignmentToProcessing } from "@/lib/orders/consignment-rollback";
import {
  DeliveryJob,
  DELIVERY_JOB_STATUS,
  DESTINATION_SOURCE,
  DISTANCE_SOURCE,
  type IDeliveryJob,
} from "@/models/delivery-job.model";
import { InventoryLocation } from "@/models/inventory-location.model";
import { getSettings } from "@/models/settings.model";
import { extraPaySnapshot, payForReturn } from "./attempt-pay";
import { financeSession, financeTransaction } from "@/lib/finance/transaction";
import { releaseConsignmentBooking } from "@/lib/shipping/consignment-booking";
import { getMapsService } from "@/lib/maps/service";
import { measureJobDistance } from "./distance";
import { historyEvent } from "./history";
import { deliverJob } from "./jobs";
import { resolveZone } from "./zones";

/**
 * What a dispatcher does to a job beyond assigning it (module spec §19):
 * confirm a delivery without the customer's code, confirm a returned parcel
 * arrived, and correct the distance or the delivery pin before pickup. Each is
 * audited; each says in words what it did. Authorisation is the route's
 * (`assign_riders`); these functions trust their caller and check the job.
 */

const label = (job: Pick<IDeliveryJob, "orderNumber">) => (job.orderNumber ? `Order #${job.orderNumber}` : "A delivery job");

async function requireJob(jobId: unknown, statuses: string[]) {
  await connectDB();
  const job = await DeliveryJob.findOne({ _id: jobId, status: { $in: statuses } }).lean<IDeliveryJob | null>();
  if (job) return job;
  if (await DeliveryJob.exists({ _id: jobId })) {
    throw new ConflictError("This job is not in a state where that can be done.", { reason: "JOB_CHANGED" });
  }
  throw new NotFoundError("Job");
}

/**
 * The customer has no code (or lost it): the dispatcher confirms the delivery
 * for the rider, with a written reason. The delivery goes through the rider's
 * own path — cash must still be exactly what is owed, pay and cash are
 * recorded to the rider, the order is marked delivered — with only the code
 * check skipped, and the override recorded on the job's proof and in the audit
 * log (on the order's timeline too).
 */
export async function confirmDeliveryWithoutCode(params: {
  jobId: unknown;
  by: unknown;
  audit: AuditContext;
  reason: string;
  cashCollected?: number;
  recipientName?: string;
  note?: string;
}): Promise<IDeliveryJob> {
  const reason = params.reason.trim();
  if (reason.length < 5) throw new ValidationError({ reason: ["Say why the code is being overridden."] });

  const job = await requireJob(params.jobId, [DELIVERY_JOB_STATUS.PICKED_UP, DELIVERY_JOB_STATUS.FAILED_ATTEMPT]);
  if (!job.riderId) throw new ConflictError("This job has no rider.", { reason: "JOB_CHANGED" });

  const delivered = await deliverJob(job._id, job.riderId, {
    cashCollected: params.cashCollected,
    recipientName: params.recipientName,
    note: params.note,
    otpOverride: { by: params.by, reason },
  });

  await audit(params.audit, {
    action: "STATUS_OVERRIDE",
    resource: "order",
    resourceId: String(job.orderId),
    resourceName: label(job),
    changes: {
      before: { jobStatus: job.status },
      after: { jobStatus: delivered.status },
      fields: ["jobStatus"],
      summary: `Delivery confirmed without the customer's code - ${reason}`,
    },
    metadata: { override: true, reason, jobId: String(job._id), riderId: String(job.riderId) },
  });
  return delivered;
}

/**
 * A returned parcel reached the branch (module spec §4). The job is marked
 * received; where the order is still alive its consignment goes back to
 * processing, ready to be sent again or refunded; and where the plan pays for
 * the trip back, the rider is paid for it now that someone has seen the
 * parcel. Safe to call twice: the second call is told it already happened.
 */
export async function confirmReturnReceived(params: {
  jobId: unknown;
  by: unknown;
  audit: AuditContext;
}): Promise<IDeliveryJob> {
  await connectDB();
  const before = await DeliveryJob.findById(params.jobId).lean<IDeliveryJob | null>();
  if (!before) throw new NotFoundError("Job");
  const returnPay = before.returnPay ?? await extraPaySnapshot(before.riderId, before.currency, "return");
  const job = await financeTransaction("delivery.return-received", async () => {
    const session = financeSession();
    const received = await DeliveryJob.findOneAndUpdate(
      { _id: params.jobId, status: DELIVERY_JOB_STATUS.RETURNED, returnReceivedAt: { $exists: false } },
      {
        $set: { returnReceivedAt: new Date(), returnReceivedBy: params.by, active: false, returnPay },
        $push: { history: historyEvent("return_received", params.by) },
      },
      { new: true, session },
    );
    if (!received) {
      const existing = await DeliveryJob.findById(params.jobId).select("status returnReceivedAt").lean<IDeliveryJob | null>();
      if (!existing) throw new NotFoundError("Job");
      throw new ConflictError(
        existing.returnReceivedAt ? "This return was already confirmed." : "This job has not been returned.",
        { reason: existing.returnReceivedAt ? "RETURN_ALREADY_RECEIVED" : "NOT_RETURNED" },
      );
    }

    await returnConsignmentToProcessing({
      orderId: received.orderId,
      subOrderId: received.subOrderId,
      audit: params.audit,
      reason: `parcel received at ${received.branchName ?? "the branch"}`,
    });
    await releaseConsignmentBooking({ orderId: received.orderId, subOrderId: received.subOrderId, owner: `rider:${received._id}`, session });
    return received;
  }, { riderWrite: true });
  await payForReturn(job);

  await audit(params.audit, {
    action: "STATUS_CHANGE",
    resource: "deliveryJob",
    resourceId: String(job._id),
    resourceName: label(job),
    changes: { after: { returnReceivedAt: job.returnReceivedAt }, fields: ["returnReceivedAt"], summary: "Returned parcel confirmed at the branch" },
  });
  return job.toObject();
}

/**
 * Types the distance by hand, before pickup (module spec §7): the pay and the
 * rider's expected pay follow it. At pickup the distance is fixed.
 */
export async function correctDistance(params: {
  jobId: unknown;
  by: unknown;
  audit: AuditContext;
  distanceKm: number;
}): Promise<IDeliveryJob> {
  if (!Number.isFinite(params.distanceKm) || params.distanceKm < 0 || params.distanceKm > 1000) {
    throw new ValidationError({ distanceKm: ["Enter the distance in km, up to 1000."] });
  }
  const before = await requireJob(params.jobId, [DELIVERY_JOB_STATUS.UNASSIGNED, DELIVERY_JOB_STATUS.ASSIGNED]);
  const distanceKm = Math.round(params.distanceKm * 100) / 100;
  const job = await DeliveryJob.findOneAndUpdate(
    { _id: params.jobId, status: { $in: [DELIVERY_JOB_STATUS.UNASSIGNED, DELIVERY_JOB_STATUS.ASSIGNED] } },
    {
      $set: { distanceKm, distanceSource: DISTANCE_SOURCE.MANUAL },
      $push: { history: historyEvent("distance_corrected", params.by, `${before.distanceKm ?? "unknown"} km to ${distanceKm} km`) },
    },
    { new: true },
  );
  if (!job) throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });

  await audit(params.audit, {
    action: "UPDATE",
    resource: "deliveryJob",
    resourceId: String(job._id),
    resourceName: label(job),
    changes: {
      before: { distanceKm: before.distanceKm ?? null, distanceSource: before.distanceSource ?? null },
      after: { distanceKm, distanceSource: DISTANCE_SOURCE.MANUAL },
      fields: ["distanceKm", "distanceSource"],
      summary: `Distance corrected from ${before.distanceKm ?? "unknown"} km to ${distanceKm} km`,
    },
  });
  return job.toObject();
}

/**
 * Moves the delivery pin, before pickup (module spec §7). The distance and the
 * zone are worked out again from the new point (the road route where the store's
 * map provider has one, else the straight line × road factor — unless a
 * dispatcher has typed the distance by hand since: that stays).
 */
export async function moveDestination(params: {
  jobId: unknown;
  by: unknown;
  audit: AuditContext;
  lat: number;
  lng: number;
}): Promise<IDeliveryJob> {
  if (
    !Number.isFinite(params.lat) ||
    !Number.isFinite(params.lng) ||
    Math.abs(params.lat) > 90 ||
    Math.abs(params.lng) > 180
  ) {
    throw new ValidationError({ lat: ["Send a valid latitude and longitude."] });
  }
  const before = await requireJob(params.jobId, [DELIVERY_JOB_STATUS.UNASSIGNED, DELIVERY_JOB_STATUS.ASSIGNED]);
  const settings = await getSettings();
  const branch = before.branchId
    ? await InventoryLocation.findById(before.branchId).select("geo").lean<{ geo?: unknown } | null>()
    : null;
  const measured =
    before.distanceSource === DISTANCE_SOURCE.MANUAL
      ? null
      : await measureJobDistance({
          branchGeo: branch?.geo,
          lat: params.lat,
          lng: params.lng,
          roadFactor: settings.delivery.roadFactor,
          maps: await getMapsService(settings),
        });
  const zone = resolveZone(settings.delivery.zones, { lat: params.lat, lng: params.lng });

  const job = await DeliveryJob.findOneAndUpdate(
    { _id: params.jobId, status: { $in: [DELIVERY_JOB_STATUS.UNASSIGNED, DELIVERY_JOB_STATUS.ASSIGNED] } },
    {
      $set: {
        "destination.lat": params.lat,
        "destination.lng": params.lng,
        "destination.source": DESTINATION_SOURCE.MANUAL,
        ...(measured ? { distanceKm: measured.distanceKm, distanceSource: measured.distanceSource } : {}),
        ...(zone ? { zoneId: zone.id, zoneName: zone.name } : {}),
      },
      ...(zone ? {} : { $unset: { zoneId: "", zoneName: "" } }),
      $push: { history: historyEvent("destination_moved", params.by) },
    },
    { new: true },
  );
  if (!job) throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });

  await audit(params.audit, {
    action: "UPDATE",
    resource: "deliveryJob",
    resourceId: String(job._id),
    resourceName: label(job),
    changes: {
      before: { lat: before.destination?.lat ?? null, lng: before.destination?.lng ?? null, distanceKm: before.distanceKm ?? null },
      after: { lat: params.lat, lng: params.lng, distanceKm: job.distanceKm ?? null },
      fields: ["destination", "distanceKm"],
      summary: "Delivery pin moved by a dispatcher",
    },
  });
  return job.toObject();
}
