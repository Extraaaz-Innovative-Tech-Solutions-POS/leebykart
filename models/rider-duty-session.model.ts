import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * One stretch of a rider being on duty: written when duty changes, so the pay
 * run can measure online time for a minimum guarantee (PLAN §6.2 M2b) and the
 * rider profile can show it. Opened by going on duty; closed by going off,
 * a document pause, a deactivation or an account deletion.
 *
 * At most one session per rider is open: `open` is `true` while it is, and is
 * removed when it closes, so the partial unique index below stops a retried
 * "go on duty" from opening a second.
 */
export const DUTY_SESSION_END_REASON = {
  /** The rider (or the admin for them) went off duty. */
  OFF_DUTY: "off_duty",
  /** An expired document paused them. */
  DOCUMENTS_PAUSED: "documents_paused",
  /** Their access was switched off. */
  DEACTIVATED: "deactivated",
  /** They deleted their account. */
  ACCOUNT_DELETED: "account_deleted",
} as const;

export type DutySessionEndReason =
  (typeof DUTY_SESSION_END_REASON)[keyof typeof DUTY_SESSION_END_REASON];

export interface IRiderDutySession {
  _id: Types.ObjectId;
  riderId: Types.ObjectId;
  startedAt: Date;
  endedAt?: Date;
  endReason?: DutySessionEndReason;
  /** `true` while the session is open; absent once it is closed. */
  open?: true;
}

const RiderDutySessionSchema = new Schema<IRiderDutySession>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date },
    endReason: { type: String, enum: Object.values(DUTY_SESSION_END_REASON) },
    open: { type: Boolean },
  },
  { timestamps: false },
);

// One open session per rider.
RiderDutySessionSchema.index({ riderId: 1 }, { unique: true, partialFilterExpression: { open: true } });
// Online minutes inside a window: a rider's sessions that overlap it.
RiderDutySessionSchema.index({ riderId: 1, startedAt: 1, endedAt: 1 });

export const RiderDutySession =
  models.RiderDutySession || model<IRiderDutySession>("RiderDutySession", RiderDutySessionSchema);
