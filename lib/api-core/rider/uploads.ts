import * as z from "zod";
import { Upload, UploadPurpose, UPLOAD_REASONS } from "@/contracts/mobile/rider/v1/uploads";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { RiderUploadError, storeRiderUpload } from "@/lib/delivery/uploads";
import { APP_UPLOAD_BODY_BYTES } from "@/lib/media-upload/shopper-uploads";

/** The form `POST /uploads` reads: the file, what it is for, and the job a proof photo belongs to. */
const UploadForm = z.object({
  file: z.unknown(),
  purpose: UploadPurpose,
  jobId: z.string().optional(),
});

const STATUS: Record<string, number> = {
  UPLOAD_TOO_LARGE: 413,
  UPLOAD_NOT_AVAILABLE: 503,
  JOB_NOT_FOUND: 404,
};

/**
 * POST /uploads: one photo or document from the Rider app, stored privately
 * (module spec §19) and recorded as this rider's. The request that uses it —
 * `/jobs/{id}/deliver` with a `proofUploadId` — names it by the id this answers
 * with. No idempotency key: the file's bytes are not part of a form request's
 * key, so the key belongs on the step that uses the id, which has one.
 */
export const riderUploadRoute = defineRoute({
  id: "uploads.create",
  method: "POST",
  path: "/uploads",
  auth: "user",
  cache: { kind: "private" },
  status: 201,
  rateLimit: { bucket: "rider:uploads:create", preset: "moderate" },
  demo: "block-mutations",
  form: { maxBytes: APP_UPLOAD_BODY_BYTES, files: ["file"] },
  reasons: { values: UPLOAD_REASONS },
  input: UploadForm,
  output: Upload,
  handler: async ({ input, session }) => {
    const rider = await requireActiveRider(session);
    try {
      return await storeRiderUpload({
        userId: rider.userId,
        purpose: input.purpose,
        jobId: input.jobId,
        file: input.file,
      });
    } catch (error) {
      if (!(error instanceof RiderUploadError)) throw error;
      const status = STATUS[error.reason] ?? 400;
      throw new MobileApiError(
        status,
        status === 404 ? "NOT_FOUND" : status === 503 ? "SERVICE_UNAVAILABLE" : "VALIDATION_ERROR",
        error.message,
        { reason: error.reason, ...(status === 400 || status === 413 ? { errors: { file: [error.message] } } : {}) },
      );
    }
  },
});
