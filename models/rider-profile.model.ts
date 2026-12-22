import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A rider's delivery profile — the `Delivery` tab on their team page.
 *
 * A rider is an ordinary team member (`User.role === "rider"`, the built-in
 * Rider role), not a staff-tier one: it carries none of `STAFF_PERMISSIONS`
 * and is never reached through `StaffProfile`/`TeamRole`. "Deliver orders" —
 * using the Rider app at all — is simply being an active rider; it needs no
 * grantable permission of its own, the same way a rider always sees their own
 * wallet.
 *
 * `locationIds` is the rider's branch scope, in the same vocabulary
 * `StaffProfile.locationIds` already uses (`InventoryLocation._id` strings).
 */
export const RIDER_VEHICLE_TYPE = {
  BICYCLE: "bicycle",
  MOTORBIKE: "motorbike",
  CAR: "car",
  VAN: "van",
  ON_FOOT: "on_foot",
} as const;

export type RiderVehicleType = (typeof RIDER_VEHICLE_TYPE)[keyof typeof RIDER_VEHICLE_TYPE];

/** Default "jobs at once" when neither the rider nor the store sets one. */
export const DEFAULT_RIDER_MAX_ACTIVE_JOBS = 5;

/** How a rider's payouts differ from the store's schedule (PLAN §6.2 M2). Each part is optional. */
export interface IRiderPayoutOverride {
  /** Hold this rider's scheduled payouts. */
  hold?: boolean;
  /** This rider's own minimum for a payout, in place of the store's. */
  minimum?: number;
  /** This rider's own schedule, in place of the store's. */
  frequency?: "off" | "weekly" | "biweekly" | "monthly";
}

/** Offers this rider received and what they did with them (rolling 30 days; kept by dispatch). */
export interface IRiderOfferStats {
  offers: number;
  accepts: number;
  declines: number;
  expiries: number;
}

export interface IRiderPayoutAccount {
  method?: string;
  accountName?: string;
  accountNumber?: string;
}

export interface IRiderProfile {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  vehicleType?: RiderVehicleType;
  numberPlate?: string;
  locationIds: string[];
  /**
   * The delivery zones (`Settings.delivery.zones[].id`) the rider covers. Empty
   * means no zone limit (module spec §4, "Who can take a job").
   */
  zoneIds: string[];
  /**
   * Set while a document the rider needs for work has expired (module spec
   * §3): no going on duty and no new jobs, though the jobs they hold can be
   * finished. Kept by the document sweep and the reviewers' decisions.
   */
  documentsPausedAt?: Date;
  /** How many open jobs this rider may hold at once. Absent = the store default. */
  maxActiveJobs?: number;
  onDuty: boolean;
  /**
   * The share of `Settings.riderPay.plans` this rider is on — one of its
   * `id`s. Absent means the plan marked `isDefault`.
   */
  payPlanId?: string;
  /** This rider's own cash-on-delivery ceiling. Absent = the store default. */
  cashLimit?: number;
  payoutAccount?: IRiderPayoutAccount;
  /**
   * How many open jobs the rider holds now, kept by every assign and finish
   * path; dispatch's atomic claim increments it against the limit. Absent on
   * a row from before Delivery v2 until the `delivery-v2` migration counts it.
   */
  openJobs?: number;
  stats?: IRiderOfferStats;
  /** The floor of this rider's balance, in place of the store's (may be negative). Absent = the store's. */
  minimumBalance?: number;
  payoutOverride?: IRiderPayoutOverride;
  /** Access switched off, independent of the account-wide `User.status`. */
  isActive: boolean;
  /** When they last delivered: auto-assign favours whoever has waited longest. */
  lastDeliveredAt?: Date;
  assignedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const PayoutAccountSchema = new Schema<IRiderPayoutAccount>(
  {
    method: { type: String, trim: true, maxlength: 60 },
    accountName: { type: String, trim: true, maxlength: 200 },
    accountNumber: { type: String, trim: true, maxlength: 200 },
  },
  { _id: false },
);

const RiderProfileSchema = new Schema<IRiderProfile>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    vehicleType: { type: String, enum: Object.values(RIDER_VEHICLE_TYPE) },
    numberPlate: { type: String, trim: true, maxlength: 32 },
    locationIds: {
      type: [String],
      default: [],
      set: (values: unknown[]) =>
        Array.isArray(values) ? values.map((value) => String(value).trim()).filter(Boolean) : [],
    },
    zoneIds: {
      type: [String],
      default: [],
      set: (values: unknown[]) =>
        Array.isArray(values) ? values.map((value) => String(value).trim()).filter(Boolean) : [],
    },
    documentsPausedAt: { type: Date },
    maxActiveJobs: { type: Number, min: 1, max: 50 },
    onDuty: { type: Boolean, default: false },
    payPlanId: { type: String, trim: true },
    cashLimit: { type: Number, min: 0 },
    payoutAccount: { type: PayoutAccountSchema },
    openJobs: { type: Number, min: 0, default: 0 },
    stats: {
      type: new Schema<IRiderOfferStats>(
        {
          offers: { type: Number, min: 0, default: 0 },
          accepts: { type: Number, min: 0, default: 0 },
          declines: { type: Number, min: 0, default: 0 },
          expiries: { type: Number, min: 0, default: 0 },
        },
        { _id: false },
      ),
    },
    minimumBalance: { type: Number },
    payoutOverride: {
      type: new Schema<IRiderPayoutOverride>(
        {
          hold: { type: Boolean },
          minimum: { type: Number, min: 0 },
          frequency: { type: String, enum: ["off", "weekly", "biweekly", "monthly"] },
        },
        { _id: false },
      ),
    },
    isActive: { type: Boolean, default: true },
    lastDeliveredAt: { type: Date },
    assignedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

// Dispatch eligibility reads "on-duty, active riders", then narrows by branch.
RiderProfileSchema.index({ onDuty: 1, isActive: 1 });
RiderProfileSchema.index({ locationIds: 1 });

RiderProfileSchema.virtual("user", {
  ref: "User",
  localField: "userId",
  foreignField: "_id",
  justOne: true,
});

export const RiderProfile =
  models.RiderProfile || model<IRiderProfile>("RiderProfile", RiderProfileSchema);
