import { Types } from "mongoose";
import { connectDB } from "@/lib/db";
import { getStorageConfig, getStorageService } from "@/lib/storage";
import {
  RiderUpload,
  RIDER_UPLOAD_PURPOSE,
  type IRiderUpload,
  type RiderUploadPurpose,
} from "@/models/rider-upload.model";
import { DeliveryJob, OPEN_DELIVERY_JOB_STATUSES } from "@/models/delivery-job.model";
import {
  isRiderDocumentKey,
  isRiderProofKey,
  RIDER_DOCUMENT_MIME_TYPES,
  RIDER_PHOTO_MIME_TYPES,
  RIDER_UPLOAD_MAX_BYTES,
  riderDocumentScope,
  riderProofScope,
} from "./private-files";

/**
 * The Rider app's upload step (module spec §19, `POST /uploads`): a file is
 * stored privately, recorded as this person's and named by an id the app sends
 * with the request that uses it. The app never sees or sends a storage key.
 */
export type RiderUploadFailure =
  | "UPLOAD_MISSING"
  | "UPLOAD_TYPE_NOT_ALLOWED"
  | "UPLOAD_TOO_LARGE"
  | "UPLOAD_NOT_AVAILABLE"
  | "UPLOAD_NOT_FOUND"
  | "JOB_NOT_FOUND";

export class RiderUploadError extends Error {
  constructor(
    readonly reason: RiderUploadFailure,
    message: string,
  ) {
    super(message);
    this.name = "RiderUploadError";
  }
}

/**
 * The switch that lets rider files sit in the store's public bucket until it
 * has a private one. Off unless it is set to 1 or true, so a store never puts
 * identity documents in a public bucket by accident.
 */
export const RIDER_UPLOADS_IN_PUBLIC_BUCKET_ENV = "STORAGE_RIDER_UPLOADS_IN_PUBLIC_BUCKET";

export function riderUploadsMayUsePublicBucket(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true)$/i.test((env[RIDER_UPLOADS_IN_PUBLIC_BUCKET_ENV] ?? "").trim());
}

let warnedAboutPublicBucket = false;

/**
 * Whether files can be kept here: a separate private bucket is set up. Without
 * one a proof photo or an identity document would sit in the public bucket,
 * which this module will not do unless the store has said so
 * (`STORAGE_RIDER_UPLOADS_IN_PUBLIC_BUCKET=1`): then they go to the public
 * bucket under keys nobody can guess (a 128-bit directory), are never handed out
 * by their public address by this app, and are opened only through short-lived
 * links — but anyone who learns a key can open the file at the bucket's public
 * address. `db:migrate private-storage` moves them once a private bucket exists.
 */
export async function riderUploadsAvailable(): Promise<boolean> {
  const config = await getStorageConfig();
  if (config.privateBucketName && config.privateBucketName !== config.bucketName) return true;
  // The retired local provider cannot take a file at all.
  if (!riderUploadsMayUsePublicBucket() || !config.bucketName || config.provider === "local") return false;
  if (!warnedAboutPublicBucket) {
    warnedAboutPublicBucket = true;
    console.warn(
      "Rider uploads are going to the public bucket (" +
        RIDER_UPLOADS_IN_PUBLIC_BUCKET_ENV +
        " is on): set up a private bucket and run db:migrate private-storage.",
    );
  }
  return true;
}

const safeName = (name: string) =>
  name.split(/[\\/]/).pop()?.normalize("NFKC").replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "") || "upload";

export async function storeRiderUpload(params: {
  userId: string;
  purpose: RiderUploadPurpose;
  /** The job a proof photo is for; it must be one of the rider's open jobs. */
  jobId?: string;
  file: unknown;
}): Promise<{ id: string; purpose: RiderUploadPurpose; mimeType: string; size: number; jobId?: string }> {
  const { file } = params;
  if (!(file instanceof File) || file.size === 0) {
    throw new RiderUploadError("UPLOAD_MISSING", 'Send one file in the form field "file".');
  }
  const allowed: readonly string[] =
    params.purpose === RIDER_UPLOAD_PURPOSE.PROOF_PHOTO ? RIDER_PHOTO_MIME_TYPES : RIDER_DOCUMENT_MIME_TYPES;
  const type = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!allowed.includes(type)) {
    throw new RiderUploadError(
      "UPLOAD_TYPE_NOT_ALLOWED",
      params.purpose === RIDER_UPLOAD_PURPOSE.PROOF_PHOTO
        ? "Send a photo (JPEG, PNG or WebP)."
        : "Send a photo or a PDF.",
    );
  }
  if (file.size > RIDER_UPLOAD_MAX_BYTES) {
    throw new RiderUploadError("UPLOAD_TOO_LARGE", `Files can be at most ${RIDER_UPLOAD_MAX_BYTES / (1024 * 1024)} MB.`);
  }
  if (!(await riderUploadsAvailable())) {
    throw new RiderUploadError("UPLOAD_NOT_AVAILABLE", "This store has not set up private storage for uploads.");
  }

  await connectDB();
  let scope: string;
  let jobObjectId: Types.ObjectId | undefined;
  if (params.purpose === RIDER_UPLOAD_PURPOSE.PROOF_PHOTO) {
    if (!params.jobId || !Types.ObjectId.isValid(params.jobId)) {
      throw new RiderUploadError("JOB_NOT_FOUND", "Say which job the photo is for.");
    }
    const job = await DeliveryJob.exists({
      _id: params.jobId,
      riderId: params.userId,
      status: { $in: OPEN_DELIVERY_JOB_STATUSES },
    });
    if (!job) throw new RiderUploadError("JOB_NOT_FOUND", "That job is not one of yours that is open.");
    jobObjectId = new Types.ObjectId(params.jobId);
    scope = riderProofScope(params.jobId);
  } else {
    scope = riderDocumentScope(params.userId);
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const filename = safeName(file.name);
  const stored = await (await getStorageService()).uploadPrivateFile(bytes, {
    fileName: filename,
    fileSize: bytes.length,
    contentType: type,
    customPath: scope,
    metadata: { uploadedBy: params.userId, purpose: params.purpose },
  });
  if (!stored.success) throw new Error("The private upload did not complete");

  const row = await RiderUpload.create({
    userId: params.userId,
    purpose: params.purpose,
    ...(jobObjectId ? { jobId: jobObjectId } : {}),
    storageKey: stored.key,
    mimeType: type,
    size: bytes.length,
    originalName: filename,
  });
  return {
    id: String(row._id),
    purpose: params.purpose,
    mimeType: type,
    size: bytes.length,
    ...(params.jobId ? { jobId: params.jobId } : {}),
  };
}

/**
 * The storage key of this rider's upload, for the request that uses it:
 * theirs, of this purpose, for this job where it names one. Claiming marks it
 * used and is safe to repeat for the same use, so a retried delivery still
 * finds its photo. Anything else reads as not found, whoever it belongs to.
 */
export async function claimRiderUpload(params: {
  userId: string;
  uploadId: string;
  purpose: RiderUploadPurpose;
  jobId?: string;
}): Promise<string> {
  if (!Types.ObjectId.isValid(params.uploadId)) throw new RiderUploadError("UPLOAD_NOT_FOUND", "That upload was not found.");
  await connectDB();
  const row = await RiderUpload.findOneAndUpdate(
    {
      _id: params.uploadId,
      userId: params.userId,
      purpose: params.purpose,
      ...(params.jobId ? { jobId: params.jobId } : {}),
    },
    { $set: { usedAt: new Date() } },
    { new: true },
  )
    .select("+storageKey")
    .lean<(IRiderUpload & { storageKey: string }) | null>();
  if (!row) throw new RiderUploadError("UPLOAD_NOT_FOUND", "That upload was not found.");
  return row.storageKey;
}

/**
 * A document sent straight to the record it belongs to — an application's
 * answer, a rider's renewal (module spec §3): checked, then kept in private
 * storage under the person's own folder. The caller records where it went
 * (`storageKey`) on that record; nothing here is shown to the app.
 */
export async function storePrivateDocument(params: { userId: string; file: unknown }): Promise<{
  storageKey: string;
  fileName: string;
  mimeType: string;
  size: number;
}> {
  const { file } = params;
  if (!(file instanceof File) || file.size === 0) {
    throw new RiderUploadError("UPLOAD_MISSING", 'Send one file in the form field "file".');
  }
  const type = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!(RIDER_DOCUMENT_MIME_TYPES as readonly string[]).includes(type)) {
    throw new RiderUploadError("UPLOAD_TYPE_NOT_ALLOWED", "Send a photo or a PDF.");
  }
  if (file.size > RIDER_UPLOAD_MAX_BYTES) {
    throw new RiderUploadError("UPLOAD_TOO_LARGE", `Files can be at most ${RIDER_UPLOAD_MAX_BYTES / (1024 * 1024)} MB.`);
  }
  if (!(await riderUploadsAvailable())) {
    throw new RiderUploadError("UPLOAD_NOT_AVAILABLE", "This store has not set up private storage for uploads.");
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const fileName = safeName(file.name);
  const stored = await (await getStorageService()).uploadPrivateFile(bytes, {
    fileName,
    fileSize: bytes.length,
    contentType: type,
    customPath: riderDocumentScope(params.userId),
    metadata: { uploadedBy: params.userId, purpose: "document" },
  });
  if (!stored.success) throw new Error("The private upload did not complete");
  return { storageKey: stored.key, fileName, mimeType: type, size: bytes.length };
}

/**
 * Deletes a stored document of the module's own (a replaced file, a rejected
 * renewal, an application past its retention). Never throws: the record that
 * pointed at it is already settled, and a file that cannot be removed now is
 * found again by the next sweep. Keys outside the module's documents are refused.
 */
export async function removePrivateDocument(key: unknown): Promise<boolean> {
  return isRiderDocumentKey(key) ? removeRiderFile(key) : false;
}

/**
 * Deletes one of the module's private files — a document or a proof photo —
 * by its storage key. Resolves whether the file is gone (one already missing
 * is gone). Keys outside the module's own folders are refused.
 */
export async function removeRiderFile(key: unknown): Promise<boolean> {
  if (!isRiderDocumentKey(key) && !isRiderProofKey(key)) return false;
  try {
    const result = await (await getStorageService()).deletePrivateFile(key as string);
    return Boolean((result as { success?: boolean }).success ?? true);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return true;
    console.error("Could not delete a stored file", key, error);
    return false;
  }
}
