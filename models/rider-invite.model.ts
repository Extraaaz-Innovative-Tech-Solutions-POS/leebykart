import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * An invitation to apply as a rider (module spec §3): a manager sends a
 * one-time link by email (and SMS) with the person's details filled in. The
 * invited person is reviewed like everyone else. Only a hash of the token is
 * stored; the link works once and expires.
 */
export interface IRiderInvite {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  /** Suggestions a reviewer sees; the reviewer decides at approval. */
  branchId?: string;
  payPlanId?: string;
  /** sha256 of the token in the link; never the token itself. */
  tokenHash: string;
  expiresAt: Date;
  usedAt?: Date;
  /** The application the invite started. */
  applicationId?: Types.ObjectId;
  createdBy: Types.ObjectId;
  /** Which channels the link was sent on. */
  sentVia: Array<"email" | "sms">;
  locale?: string;
  createdAt: Date;
}

const RiderInviteSchema = new Schema<IRiderInvite>(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 320 },
    phone: { type: String, trim: true, maxlength: 50 },
    branchId: { type: String },
    payPlanId: { type: String },
    tokenHash: { type: String, required: true, unique: true, select: false },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date },
    applicationId: { type: Schema.Types.ObjectId, ref: "RiderApplication" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    sentVia: { type: [String], enum: ["email", "sms"], default: [] },
    locale: { type: String, maxlength: 12 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

RiderInviteSchema.index({ email: 1, createdAt: -1 });
// Unused invites are removed after they expire, with a month's grace for the list.
RiderInviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export const RiderInvite = models.RiderInvite || model<IRiderInvite>("RiderInvite", RiderInviteSchema);
