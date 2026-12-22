import * as z from "zod";
import {
  DeliverJobRequest,
  FailJobRequest,
  FailJobResult,
  DeliveredJob,
  Job,
  JobList,
  JobListQuery,
  JOB_REASONS,
  OtpReminderResult,
} from "@/contracts/mobile/rider/v1/jobs";
import { defineRoute } from "@/lib/api-core/registry";
import { NotFoundError } from "@/lib/api/errors";
import { afterTimeCursor, encodeTimeCursor } from "@/lib/api-core/shop/time-cursor";
import { connectDB } from "@/lib/db";
import { DeliveryJob, OPEN_DELIVERY_JOB_STATUSES, type IDeliveryJob } from "@/models/delivery-job.model";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { buildRiderJobView, newJobViewContext } from "@/lib/delivery/job-view";
import { getRiderWallet } from "@/lib/delivery/wallet";
import { deliverJob, failJob, pickupJob, remindJobOtp, resendJobOtp, returnJob } from "@/lib/delivery/jobs";
import { MobileApiError } from "@/lib/api-core/errors";
import { claimRiderUpload, RiderUploadError } from "@/lib/delivery/uploads";
import { RIDER_UPLOAD_PURPOSE } from "@/models/rider-upload.model";
import { JOB_ROUTE_REASONS, JobRoute, JobRouteQuery } from "@/contracts/mobile/rider/v1/route";
import { JobRouteError, routeForJob } from "@/lib/delivery/job-route";

const reasons = { values: JOB_REASONS };

async function requireOwnJob(jobId: string, riderId: string): Promise<IDeliveryJob> {
  await connectDB();
  const job = await DeliveryJob.findOne({ _id: jobId, riderId }).lean();
  if (!job) throw new NotFoundError("Job");
  return job as unknown as IDeliveryJob;
}

export const riderJobListRoute = defineRoute({
  id: "jobs.list",
  method: "GET",
  path: "/jobs",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:jobs:list", preset: "lenient" },
  demo: "default",
  input: JobListQuery,
  output: JobList,
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    await connectDB();
    const limit = input.limit || 20;
    const query: Record<string, unknown> = { riderId: rider.userId };
    if (input.status === "active") query.status = { $in: OPEN_DELIVERY_JOB_STATUSES };
    else if (input.status === "done") query.status = { $nin: OPEN_DELIVERY_JOB_STATUSES };
    if (input.cursor) Object.assign(query, afterTimeCursor(input.cursor));

    const rows = await DeliveryJob.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();
    const page = rows.slice(0, limit);
    const context = newJobViewContext();
    const items = await Promise.all(
      page.map((row) => buildRiderJobView(row as unknown as IDeliveryJob, rider.payPlanId, context)),
    );
    return {
      items,
      nextCursor: rows.length > limit ? encodeTimeCursor(page[page.length - 1]) : null,
    };
  },
});

export const riderJobDetailRoute = defineRoute({
  id: "jobs.detail",
  method: "GET",
  path: "/jobs/{id}",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:jobs:detail", preset: "lenient" },
  demo: "default",
  output: Job,
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    const job = await requireOwnJob(params.id, rider.userId);
    return buildRiderJobView(job, rider.payPlanId);
  },
});

/**
 * GET /jobs/{id}/route: the way from where the rider is to the job's next
 * stop, for the app's own map (lib/delivery/job-route.ts). A read, but one
 * that may spend the store's map quota: kept for a few minutes per spot, and
 * limited like the other job reads.
 */
export const riderJobRouteRoute = defineRoute({
  id: "jobs.route",
  method: "GET",
  path: "/jobs/{id}/route",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:jobs:route", preset: "lenient" },
  demo: "default",
  reasons: { values: JOB_ROUTE_REASONS },
  input: JobRouteQuery,
  output: JobRoute,
  handler: async ({ session, params, input, locale }) => {
    const rider = await requireActiveRider(session);
    const job = await requireOwnJob(params.id, rider.userId);
    const [lat, lng] = input.from.split(",").map((part) => Number(part.trim()));
    try {
      return await routeForJob({ job, from: { lat, lng }, language: locale });
    } catch (error) {
      if (!(error instanceof JobRouteError)) throw error;
      if (error.reason === "ROUTE_UNAVAILABLE") {
        throw new MobileApiError(503, "SERVICE_UNAVAILABLE", error.message, {
          reason: error.reason,
          headers: { "Retry-After": "30" },
        });
      }
      throw new MobileApiError(409, "CONFLICT", error.message, {
        reason: error.reason,
        ...(error.stop ? { details: { stop: error.stop } } : {}),
      });
    }
  },
});

export const riderJobPickupRoute = defineRoute({
  id: "jobs.pickup",
  method: "POST",
  path: "/jobs/{id}/pickup",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:jobs:pickup", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  reasons,
  output: Job,
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    const job = await pickupJob(params.id, rider.userId);
    return buildRiderJobView(job, rider.payPlanId);
  },
});

export const riderJobDeliverRoute = defineRoute({
  id: "jobs.deliver",
  method: "POST",
  path: "/jobs/{id}/deliver",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:jobs:deliver", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  reasons,
  input: DeliverJobRequest,
  output: DeliveredJob,
  handler: async ({ session, params, input }) => {
    const rider = await requireActiveRider(session);
    // The photo is named by an id the rider's own upload answered with; the
    // storage key it stands for never reaches the app, and only fields this
    // route means to take reach the delivery (not, say, a dispatcher's override).
    let proofPhotoKey: string | undefined;
    if (input.proofUploadId) {
      try {
        proofPhotoKey = await claimRiderUpload({
          userId: rider.userId,
          uploadId: input.proofUploadId,
          purpose: RIDER_UPLOAD_PURPOSE.PROOF_PHOTO,
          jobId: params.id,
        });
      } catch (error) {
        if (!(error instanceof RiderUploadError)) throw error;
        throw new MobileApiError(409, "CONFLICT", error.message, { reason: "UPLOAD_NOT_FOUND" });
      }
    }
    const job = await deliverJob(params.id, rider.userId, {
      otp: input.otp,
      cashCollected: input.cashCollected,
      cashReceived: input.cashReceived,
      changeToWallet: input.changeToWallet,
      recipientName: input.recipientName,
      note: input.note,
      proofPhotoKey,
    });
    // What the delivery did to the rider's wallet, so the app need not ask.
    const [view, wallet] = await Promise.all([buildRiderJobView(job, rider.payPlanId), getRiderWallet(rider.userId)]);
    return {
      ...view,
      wallet: { currency: wallet.currency || view.currency, cashHeld: wallet.cashHeld, earnings: wallet.earnings },
    };
  },
});

export const riderJobFailRoute = defineRoute({
  id: "jobs.fail",
  method: "POST",
  path: "/jobs/{id}/fail",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:jobs:fail", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  reasons,
  input: FailJobRequest,
  output: FailJobResult,
  handler: async ({ session, params, input }) => {
    const rider = await requireActiveRider(session);
    const job = await failJob(params.id, rider.userId, input);
    return {
      job: await buildRiderJobView(job, rider.payPlanId),
      canRetry: job.attempts.length < job.attemptLimit,
    };
  },
});

export const riderJobReturnRoute = defineRoute({
  id: "jobs.return",
  method: "POST",
  path: "/jobs/{id}/return",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:jobs:return", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  reasons,
  output: Job,
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    const job = await returnJob(params.id, rider.userId);
    return buildRiderJobView(job, rider.payPlanId);
  },
});

/**
 * POST /jobs/{id}/otp/remind: the rider is at the door, so the customer is sent
 * the job's code again (the same code). Once per trip; see `OtpReminderResult`.
 */
export const riderJobOtpRemindRoute = defineRoute({
  id: "jobs.otp.remind",
  method: "POST",
  path: "/jobs/{id}/otp/remind",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:jobs:otp-remind", preset: "moderate" },
  demo: "default",
  idempotency: "required",
  reasons,
  output: OtpReminderResult,
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    return remindJobOtp(params.id, rider.userId);
  },
});

export const riderJobOtpResendRoute = defineRoute({
  id: "jobs.otp.resend",
  method: "POST",
  path: "/jobs/{id}/otp/resend",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:jobs:otp-resend", preset: "strict" },
  demo: "default",
  idempotency: "required",
  reasons,
  output: z.object({ sent: z.literal(true) }),
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    await resendJobOtp(params.id, rider.userId);
    return { sent: true as const };
  },
});
