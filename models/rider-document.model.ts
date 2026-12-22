import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A rider's document and its expiry (module spec §3, §17): the licence, the
 * vehicle papers. It starts as an application's document when the rider is
 * approved. The store reminds the rider and the reviewers before it expires;
 * once a document needed for work has expired the rider cannot go on duty or
 * receive new jobs (they can finish the jobs they hold) until they upload a
 * renewal and a reviewer accepts it.
 */
export interface IRiderDocumentFile {
  /** Private storage key; opened only through short-lived links, never sent to an app. */
  storageKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  expiresOn?: Date;
  uploadedAt: Date;
}

export interface IRiderDocumentEvent {
  at: Date;
  event:
    | "added"
    | "renewal_uploaded"
    | "renewal_accepted"
    | "renewal_rejected"
    | "reminder"
    | "expired";
  by?: Types.ObjectId;
  note?: string;
}

export interface IRiderDocument {
  _id: Types.ObjectId;
  riderId: Types.ObjectId;
  /** The form field it answers; one current document per key per rider. */
  key: string;
  label?: string;
  current: IRiderDocumentFile;
  neededForWork: boolean;
  /** A renewal the rider uploaded, waiting for a reviewer. */
  renewal?: IRiderDocumentFile;
  /** The reminder days already sent for the current expiry date (`30`, `7`). */
  remindedDays: number[];
  /** When the rider and the reviewers were told it expired. */
  expiredNotifiedAt?: Date;
  history: IRiderDocumentEvent[];
  createdAt: Date;
  updatedAt: Date;
}

const FileSchema = new Schema<IRiderDocumentFile>(
  {
    storageKey: { type: String, required: true, select: false },
    fileName: { type: String, required: true, maxlength: 255 },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 0 },
    expiresOn: { type: Date },
    uploadedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: false },
);

const RiderDocumentSchema = new Schema<IRiderDocument>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    key: { type: String, required: true, maxlength: 80 },
    label: { type: String, trim: true, maxlength: 200 },
    current: { type: FileSchema, required: true },
    neededForWork: { type: Boolean, default: false },
    renewal: { type: FileSchema },
    remindedDays: { type: [Number], default: [] },
    expiredNotifiedAt: { type: Date },
    history: {
      type: [
        new Schema<IRiderDocumentEvent>(
          {
            at: { type: Date, required: true, default: Date.now },
            event: {
              type: String,
              enum: ["added", "renewal_uploaded", "renewal_accepted", "renewal_rejected", "reminder", "expired"],
              required: true,
            },
            by: { type: Schema.Types.ObjectId, ref: "User" },
            note: { type: String, trim: true, maxlength: 1000 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

RiderDocumentSchema.index({ riderId: 1, key: 1 }, { unique: true });
// The sweep looks at documents by the date they run out.
RiderDocumentSchema.index({ "current.expiresOn": 1 });
RiderDocumentSchema.index({ renewal: 1 }, { partialFilterExpression: { renewal: { $exists: true } } });

export const RiderDocument = models.RiderDocument || model<IRiderDocument>("RiderDocument", RiderDocumentSchema);
