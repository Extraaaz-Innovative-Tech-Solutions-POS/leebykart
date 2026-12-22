import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A file a rider (or applicant) sent through the Rider app's upload step and
 * has not yet attached to anything (module spec §19: `POST /uploads` stores a
 * proof photo privately; the delivery then names it by id). The app never
 * sees or sends a storage key: it sends the id, and the server resolves it,
 * checking whose it is and what it was for, so one rider cannot attach
 * another's file.
 *
 * An upload nothing claims is removed with its file by the retention sweep.
 */
export const RIDER_UPLOAD_PURPOSE = {
  PROOF_PHOTO: "proof_photo",
  APPLICATION_DOCUMENT: "application_document",
  DOCUMENT_RENEWAL: "document_renewal",
} as const;

export type RiderUploadPurpose = (typeof RIDER_UPLOAD_PURPOSE)[keyof typeof RIDER_UPLOAD_PURPOSE];

export interface IRiderUpload {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  purpose: RiderUploadPurpose;
  /** The job a proof photo is for. */
  jobId?: Types.ObjectId;
  /** Private storage key; never sent to an app. */
  storageKey: string;
  mimeType: string;
  size: number;
  originalName?: string;
  /** Set when a delivery or an application document used it. */
  usedAt?: Date;
  createdAt: Date;
}

const RiderUploadSchema = new Schema<IRiderUpload>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    purpose: { type: String, enum: Object.values(RIDER_UPLOAD_PURPOSE), required: true },
    jobId: { type: Schema.Types.ObjectId, ref: "DeliveryJob" },
    storageKey: { type: String, required: true, select: false },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 0 },
    originalName: { type: String, trim: true, maxlength: 255 },
    usedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

RiderUploadSchema.index({ userId: 1, purpose: 1, createdAt: -1 });
// The retention sweep finds unclaimed uploads by age.
RiderUploadSchema.index({ usedAt: 1, createdAt: 1 });

export const RiderUpload =
  models.RiderUpload || model<IRiderUpload>("RiderUpload", RiderUploadSchema);
