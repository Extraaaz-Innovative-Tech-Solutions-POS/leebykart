/**
 * Where the rider module keeps private files (module spec §5, §20): proof
 * photos, and the identity and vehicle documents of riders and applicants.
 * Both live in the private bucket under their own roots and are opened only
 * through short-lived links, by people who may see them.
 */
export const RIDER_PROOF_KEY_PREFIX = "rider-proofs/";
export const RIDER_DOCUMENT_KEY_PREFIX = "rider-documents/";

/** A proof photo: a picture, from the phone's camera. */
export const RIDER_PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** A document: a picture of it, or a PDF. */
export const RIDER_DOCUMENT_MIME_TYPES = [...RIDER_PHOTO_MIME_TYPES, "application/pdf"] as const;

/**
 * The most a rider's upload may be. The proxy cuts `/api/mobile` bodies at
 * about 10 MB, and a phone photo is compressed before it is sent, so 6 MB
 * leaves room for the form around it.
 */
export const RIDER_UPLOAD_MAX_BYTES = 6 * 1024 * 1024;

const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/;

function isKeyUnder(value: unknown, prefix: string): boolean {
  if (typeof value !== "string" || !value.startsWith(prefix) || value.length > 512) return false;
  // "." and ".." segments would let a crafted key leave its root on the local
  // provider and read other private files.
  return value.split("/").every((segment) => SAFE_SEGMENT.test(segment) && segment !== "." && segment !== "..");
}

export const isRiderProofKey = (value: unknown) => isKeyUnder(value, RIDER_PROOF_KEY_PREFIX);
export const isRiderDocumentKey = (value: unknown) => isKeyUnder(value, RIDER_DOCUMENT_KEY_PREFIX);

/** The storage folder one job's proof photos go under. */
export function riderProofScope(jobId: unknown): string {
  return `${RIDER_PROOF_KEY_PREFIX}${String(jobId).replace(/[^a-zA-Z0-9_-]/g, "") || "unscoped"}/`;
}

/** The storage folder one person's documents go under. */
export function riderDocumentScope(userId: unknown): string {
  return `${RIDER_DOCUMENT_KEY_PREFIX}${String(userId).replace(/[^a-zA-Z0-9_-]/g, "") || "unscoped"}/`;
}

/** How long proof photos are kept (module spec §5). */
export const PROOF_PHOTO_RETENTION_DAYS = 90;
