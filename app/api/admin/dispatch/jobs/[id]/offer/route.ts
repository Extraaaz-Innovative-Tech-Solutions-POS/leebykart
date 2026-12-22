import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { DeliveryJob, DELIVERY_JOB_STATUS, type IDeliveryJob } from "@/models/delivery-job.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { getSettings } from "@/models/settings.model";
import { cancelUnpickedJobIfOrderCancelled, orderCancelledError } from "@/lib/delivery/cancellation";
import { offerJob } from "@/lib/delivery/offers";
import { notifyRiderOfOffer } from "@/lib/delivery/notify-offers";

/**
 * POST /api/admin/dispatch/jobs/[id]/offer { riderId } — a dispatcher offers a
 * waiting job to one rider, who answers in the Rider app like any offer. Only
 * where the store runs offer mode: in direct mode nothing would close a
 * lapsed offer. The rider's own limits are checked here; the server decides
 * again when the rider accepts.
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:offer" }, demo: "block-mutations" },
  async ({ request, params }) => {
    const { id } = params;
    const body = await request.json().catch(() => ({}));
    const riderId = String(body.riderId || "");
    if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Job");
    if (!Types.ObjectId.isValid(riderId)) throw new ValidationError({ riderId: ["Send a valid riderId."] });

    await connectDB();
    const settings = await getSettings();
    if (!settings.delivery?.enabled) throw new ConflictError("Rider delivery is switched off.", { reason: "DELIVERY_OFF" });
    if (settings.delivery.dispatch?.mode !== "offer") {
      throw new ConflictError("Offers are off. Turn on offer mode in Settings → Delivery.", { reason: "OFFER_MODE_OFF" });
    }

    const job = await DeliveryJob.findOne({ _id: id, status: DELIVERY_JOB_STATUS.UNASSIGNED }).lean<IDeliveryJob>();
    if (!job) throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });
    if (job.offer) throw new ConflictError("This job is already offered to a rider.", { reason: "OFFER_OPEN" });
    if (await cancelUnpickedJobIfOrderCancelled(job)) throw orderCancelledError();

    const profile = await RiderProfile.findOne({ userId: riderId, isActive: true }).lean();
    if (!profile) throw new ValidationError({ riderId: ["Not an active rider."] });
    if (profile.documentsPausedAt) throw new ConflictError("This rider cannot take this job.", { reason: "DOCUMENT_EXPIRED" });
    if (job.branchId && profile.locationIds?.length && !profile.locationIds.includes(String(job.branchId))) {
      throw new ConflictError("This rider cannot take this job.", { reason: "WRONG_BRANCH" });
    }
    const maxActive = profile.maxActiveJobs || settings.delivery.maxActiveJobsDefault;
    if ((profile.openJobs ?? 0) >= maxActive) {
      throw new ConflictError("This rider cannot take this job.", { reason: "AT_JOB_LIMIT" });
    }

    const offered = await offerJob(job, riderId, {
      now: new Date(),
      round: (job.declines?.length ?? 0) + 1,
      timeoutSeconds: settings.delivery.dispatch.offerTimeoutSeconds,
    });
    if (!offered) throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });
    await notifyRiderOfOffer({ riderId, job: offered, expiresAt: new Date(offered.offer!.expiresAt) });
    return successResponse({ job: offered });
  },
);
