import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * An application to become a rider (module spec §3, §17). People apply from
 * the Rider app, the website or an invite; the store reviews every application
 * before anyone delivers. A reviewer approves, rejects, or sends it back with
 * the fields and documents to fix, and every round is kept.
 *
 *   draft -> submitted -> in_review -> approved
 *                  \          \-> changes_needed -> (resubmit) submitted ...
 *                   \-> rejected     (apply again after the waiting period)
 *   an applicant can withdraw at any point before a decision.
 */
export const RIDER_APPLICATION_STATUS = {
  DRAFT: "draft",
  SUBMITTED: "submitted",
  IN_REVIEW: "in_review",
  CHANGES_NEEDED: "changes_needed",
  APPROVED: "approved",
  REJECTED: "rejected",
  WITHDRAWN: "withdrawn",
} as const;
export type RiderApplicationStatus = (typeof RIDER_APPLICATION_STATUS)[keyof typeof RIDER_APPLICATION_STATUS];

/** An application that has not come to a decision: a person may have only one at a time. */
export const OPEN_APPLICATION_STATUSES: RiderApplicationStatus[] = [
  RIDER_APPLICATION_STATUS.DRAFT,
  RIDER_APPLICATION_STATUS.SUBMITTED,
  RIDER_APPLICATION_STATUS.IN_REVIEW,
  RIDER_APPLICATION_STATUS.CHANGES_NEEDED,
];

/** An application its applicant may still change: a draft, or sent back for changes. */
export const EDITABLE_APPLICATION_STATUSES: RiderApplicationStatus[] = [
  RIDER_APPLICATION_STATUS.DRAFT,
  RIDER_APPLICATION_STATUS.CHANGES_NEEDED,
];

/** An application a reviewer may decide. */
export const DECIDABLE_APPLICATION_STATUSES: RiderApplicationStatus[] = [
  RIDER_APPLICATION_STATUS.SUBMITTED,
  RIDER_APPLICATION_STATUS.IN_REVIEW,
];

export const RIDER_APPLICATION_SOURCE = { APP: "app", WEBSITE: "website", INVITE: "invite" } as const;
export type RiderApplicationSource = (typeof RIDER_APPLICATION_SOURCE)[keyof typeof RIDER_APPLICATION_SOURCE];

export const DOCUMENT_REVIEW = { PENDING: "pending", ACCEPTED: "accepted", CHANGES: "changes_requested" } as const;
export type DocumentReview = (typeof DOCUMENT_REVIEW)[keyof typeof DOCUMENT_REVIEW];

export interface IApplicationDocument {
  _id: Types.ObjectId;
  /** The form field this document answers (`nationalId`, `drivingLicence`, …). */
  key: string;
  /** Private storage key; opened only through short-lived links, never sent to an app. */
  storageKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  /** The date the document runs out, where the form asks for one. */
  expiresOn?: Date;
  /** Whether the rider is paused when it expires. */
  neededForWork: boolean;
  uploadedAt: Date;
  review: DocumentReview;
  reviewNote?: string;
}

export interface IReviewNote {
  key: string;
  note: string;
}

export interface IReviewRound {
  number: number;
  decision: "changes_needed" | "rejected" | "approved";
  at: Date;
  by: Types.ObjectId;
  /** A general note to the applicant. */
  note?: string;
  /** The fields and documents to fix, each with the reviewer's note. */
  fields: IReviewNote[];
  documents: IReviewNote[];
  /** The reason, for a rejection. */
  reason?: string;
}

export interface IRiderApplication {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  source: RiderApplicationSource;
  inviteId?: Types.ObjectId;
  status: RiderApplicationStatus;
  /** True while the application is undecided: what the one-open-application index keys on. */
  open: boolean;
  /** Answers by form field key: text, a tick, or (a multiple choice) a list. */
  answers: Record<string, string | boolean | string[]>;
  documents: IApplicationDocument[];
  /** What the reviewer asked to be fixed in the latest round; cleared when the applicant resubmits. */
  changes?: { fields: IReviewNote[]; documents: IReviewNote[]; note?: string; requestedAt: Date };
  rounds: IReviewRound[];
  /** The reviewer who took it, so nobody else decides it while they look. */
  review?: { by: Types.ObjectId; at: Date };
  decision?: {
    decision: "approved" | "rejected";
    by: Types.ObjectId;
    at: Date;
    reason?: string;
    branchIds?: string[];
    zoneIds?: string[];
    payPlanId?: string;
    maxActiveJobs?: number;
    cashLimit?: number;
  };
  /** The language the applicant works in, for what is sent to them. */
  locale?: string;
  firstSubmittedAt?: Date;
  submittedAt?: Date;
  decidedAt?: Date;
  withdrawnAt?: Date;
  /** After a rejection: when the applicant may apply again. */
  reapplyAt?: Date;
  /** When the files of a rejected or withdrawn application are deleted. */
  purgeAt?: Date;
  filesPurgedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const NoteSchema = new Schema<IReviewNote>(
  { key: { type: String, required: true, maxlength: 80 }, note: { type: String, required: true, trim: true, maxlength: 1000 } },
  { _id: false },
);

const RiderApplicationSchema = new Schema<IRiderApplication>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    source: { type: String, enum: Object.values(RIDER_APPLICATION_SOURCE), required: true },
    inviteId: { type: Schema.Types.ObjectId, ref: "RiderInvite" },
    status: { type: String, enum: Object.values(RIDER_APPLICATION_STATUS), required: true, default: "draft" },
    open: { type: Boolean, required: true, default: true },
    answers: { type: Schema.Types.Mixed, default: () => ({}) },
    documents: {
      type: [
        new Schema<IApplicationDocument>({
          key: { type: String, required: true, maxlength: 80 },
          storageKey: { type: String, required: true, select: false },
          fileName: { type: String, required: true, maxlength: 255 },
          mimeType: { type: String, required: true },
          size: { type: Number, required: true, min: 0 },
          expiresOn: { type: Date },
          neededForWork: { type: Boolean, default: false },
          uploadedAt: { type: Date, required: true, default: Date.now },
          review: { type: String, enum: Object.values(DOCUMENT_REVIEW), default: "pending" },
          reviewNote: { type: String, trim: true, maxlength: 1000 },
        }),
      ],
      default: [],
    },
    changes: {
      type: new Schema(
        {
          fields: { type: [NoteSchema], default: [] },
          documents: { type: [NoteSchema], default: [] },
          note: { type: String, trim: true, maxlength: 2000 },
          requestedAt: { type: Date, required: true },
        },
        { _id: false },
      ),
    },
    rounds: {
      type: [
        new Schema<IReviewRound>(
          {
            number: { type: Number, required: true },
            decision: { type: String, enum: ["changes_needed", "rejected", "approved"], required: true },
            at: { type: Date, required: true },
            by: { type: Schema.Types.ObjectId, ref: "User", required: true },
            note: { type: String, trim: true, maxlength: 2000 },
            fields: { type: [NoteSchema], default: [] },
            documents: { type: [NoteSchema], default: [] },
            reason: { type: String, trim: true, maxlength: 2000 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    review: {
      type: new Schema({ by: { type: Schema.Types.ObjectId, ref: "User", required: true }, at: { type: Date, required: true } }, { _id: false }),
    },
    decision: {
      type: new Schema(
        {
          decision: { type: String, enum: ["approved", "rejected"], required: true },
          by: { type: Schema.Types.ObjectId, ref: "User", required: true },
          at: { type: Date, required: true },
          reason: { type: String, trim: true, maxlength: 2000 },
          branchIds: { type: [String], default: undefined },
          zoneIds: { type: [String], default: undefined },
          payPlanId: { type: String },
          maxActiveJobs: { type: Number },
          cashLimit: { type: Number },
        },
        { _id: false },
      ),
    },
    locale: { type: String, maxlength: 12 },
    firstSubmittedAt: { type: Date },
    submittedAt: { type: Date },
    decidedAt: { type: Date },
    withdrawnAt: { type: Date },
    reapplyAt: { type: Date },
    purgeAt: { type: Date },
    filesPurgedAt: { type: Date },
  },
  { timestamps: true, minimize: false },
);

// One open application per person (module spec §3).
RiderApplicationSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { open: true }, name: "one_open_application" },
);
RiderApplicationSchema.index({ userId: 1, createdAt: -1 });
// The queue: by status, oldest submitted first.
RiderApplicationSchema.index({ status: 1, submittedAt: 1 });
RiderApplicationSchema.index({ source: 1, status: 1 });
// The retention sweep finds expired files by date.
RiderApplicationSchema.index({ purgeAt: 1 }, { partialFilterExpression: { purgeAt: { $exists: true } } });

export const RiderApplication =
  models.RiderApplication || model<IRiderApplication>("RiderApplication", RiderApplicationSchema);
