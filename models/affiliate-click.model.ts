/**
 * AffiliateClick — one row per `/r/{code}` visit that passed the program and
 * consent checks (P0-2, P0-3).
 *
 * Kept only 90 days: a click is evidence for de-duplication and for the
 * click-count an affiliate's dashboard shows, never the record attribution
 * itself relies on past the `attributionWindowDays` the click granted —
 * `Order.attribution` is what a paid order keeps forever. No raw IP: `ipHash`
 * is an HMAC, matching how `AffiliateClick` was scoped in the data model
 * table ("Raw IP রাখা হয় না").
 */

import mongoose, { Schema, Document, Model, Types } from "mongoose";
import { TRACKING_CODE_PROGRAM, type TrackingCodeProgram } from "./tracking-code.model";

export interface IAffiliateClick extends Document {
  trackingCodeId: Types.ObjectId;
  /** Denormalized so a click row reads without a join once the code is gone. */
  code: string;
  program: TrackingCodeProgram;
  landingPath: string;
  referrerHost?: string;
  /** HMAC of the client IP — never the IP itself. */
  ipHash?: string;
  /** Cut to 200 chars. */
  userAgent?: string;
  /** The `storify_vid` cookie value — de-duplicates repeat clicks. */
  visitorId?: string;
  isBot: boolean;
  createdAt: Date;
}

const AffiliateClickSchema = new Schema<IAffiliateClick>(
  {
    trackingCodeId: {
      type: Schema.Types.ObjectId,
      ref: "TrackingCode",
      required: true,
    },
    code: { type: String, required: true, uppercase: true, trim: true },
    program: {
      type: String,
      enum: Object.values(TRACKING_CODE_PROGRAM),
      required: true,
    },
    landingPath: { type: String, required: true, trim: true, maxlength: 2048 },
    referrerHost: { type: String, trim: true, maxlength: 255 },
    ipHash: { type: String, trim: true },
    userAgent: { type: String, trim: true, maxlength: 200 },
    visitorId: { type: String, trim: true },
    isBot: { type: Boolean, default: false },
  },
  // No `updatedAt`: a click is written once and never changes.
  { timestamps: { createdAt: true, updatedAt: false } },
);

// The de-duplication window (one row per visitor, code and 30 minutes) and
// a code's own click count both scan this.
AffiliateClickSchema.index({ trackingCodeId: 1, createdAt: -1 });
// A click earns its keep for the attribution window and the dashboards that
// read it; past 90 days it is only ever historic noise.
AffiliateClickSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const AffiliateClick: Model<IAffiliateClick> =
  mongoose.models.AffiliateClick ||
  mongoose.model<IAffiliateClick>("AffiliateClick", AffiliateClickSchema);
