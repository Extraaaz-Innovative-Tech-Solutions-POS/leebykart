import * as z from "zod";

/**
 * A rider's documents and their expiry (module spec §3). The licence and
 * vehicle papers the rider applied with are kept as their documents, each with
 * the date it runs out. The store reminds the rider 30 and 7 days before (the
 * days are the store's), and once a document needed for work has expired the
 * rider cannot go on duty or receive new jobs — they can finish the jobs they
 * hold — until they upload the renewed document and its new expiry date here
 * and a reviewer accepts it.
 *
 *   GET  /me/documents          my documents with their expiry and status
 *   POST /me/documents/{key}    upload a renewed document and its expiry date
 */

export const DOCUMENT_STATUSES = [
  /** No expiry, or not yet near it. */
  "valid",
  /** Inside the store's first reminder window: renew it soon. */
  "expiring",
  "expired",
  /** A renewal is waiting for a reviewer. */
  "under_review",
] as const;
export const DocumentStatus = z.enum(DOCUMENT_STATUSES);
export type DocumentStatus = z.infer<typeof DocumentStatus>;

export const RiderDocument = z.object({
  key: z.string(),
  label: z.string(),
  status: DocumentStatus,
  /** The rider is paused while it is expired. */
  neededForWork: z.boolean(),
  fileName: z.string(),
  mimeType: z.string(),
  /** `YYYY-MM-DD`. */
  expiresOn: z.string().optional(),
  /** Days until it expires; negative once it has. */
  daysLeft: z.number().int().optional(),
  uploadedAt: z.string(),
  /** The renewal a reviewer has yet to accept. */
  renewal: z
    .object({
      fileName: z.string(),
      expiresOn: z.string().optional(),
      uploadedAt: z.string(),
    })
    .optional(),
});
export type RiderDocument = z.infer<typeof RiderDocument>;

export const MyDocuments = z.object({
  items: z.array(RiderDocument),
  /** A document needed for work has expired: no going on duty, no new jobs. */
  paused: z.boolean(),
});
export type MyDocuments = z.infer<typeof MyDocuments>;

/** The form `POST /me/documents/{key}` reads: the renewed file and the date it now runs out. */
export const RenewDocumentForm = z.object({
  file: z.unknown(),
  /** `YYYY-MM-DD`, after today; required for a document that has an expiry. */
  expiresOn: z.string().max(10).optional(),
});

export const DOCUMENT_REASONS = [
  "DOCUMENT_NOT_FOUND",
  /** The document has an expiry date: send the new one. */
  "EXPIRY_REQUIRED",
  "EXPIRY_NOT_IN_FUTURE",
  "UPLOAD_MISSING",
  "UPLOAD_TYPE_NOT_ALLOWED",
  "UPLOAD_TOO_LARGE",
  "UPLOAD_NOT_AVAILABLE",
] as const;
