import * as z from "zod";

/**
 * What a file is sent for. The app sends the file and its purpose to
 * `POST /uploads` (a form with `purpose`, `file` and, for a proof photo, the
 * `jobId`), keeps the `id` that comes back and names it in the request that
 * uses it: `proofUploadId` on `/jobs/{id}/deliver`. The file itself is stored
 * privately and never comes back to the app; the app never sees or sends a
 * storage key.
 */
export const UPLOAD_PURPOSES = ["proof_photo", "document_renewal"] as const;
export const UploadPurpose = z.enum(UPLOAD_PURPOSES);
export type UploadPurpose = z.infer<typeof UploadPurpose>;

export const Upload = z.object({
  id: z.string(),
  purpose: UploadPurpose,
  mimeType: z.string(),
  size: z.number(),
  /** The job a proof photo is for. */
  jobId: z.string().optional(),
});
export type Upload = z.infer<typeof Upload>;

export const UPLOAD_REASONS = [
  "UPLOAD_MISSING",
  "UPLOAD_TYPE_NOT_ALLOWED",
  "UPLOAD_TOO_LARGE",
  /** The store has no private storage set up, so photos and documents cannot be kept. */
  "UPLOAD_NOT_AVAILABLE",
  "JOB_NOT_FOUND",
] as const;
