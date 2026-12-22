import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";
import type { LedgerBook } from "@/lib/finance/accounts";
import type { EncryptedSecret } from "@/lib/auth/secret-box";
import { isUsableLatLng } from "@/lib/locations/vendor-geo";

const { Schema, models, model } = mongoose;

/**
 * A delivery job: one consignment a store rider carries, from assignment to
 * delivery or return. One job per (order, consignment) — the unique index
 * below is what stops a retried "create job" call from making two.
 *
 * Figure 2 of the module spec: `unassigned → assigned → picked_up →
 * delivered`, with `failed_attempt` looping back to `picked_up` for a retry
 * until `attemptLimit` is reached, then `returned`; `unassigned`/`assigned`
 * may be `cancelled` (the order was); nothing moves backwards otherwise.
 *
 * Items, the customer's name/phone and the shipping address are deliberately
 * NOT snapshotted here: the order is the one place they live, and a handler
 * reads them from `Order` at request time (gating what a rider sees by the
 * job's own status — "while the job is open", "afterwards only the area and
 * order number" — in lib/delivery/job-view.ts), rather than keeping a second
 * copy that could drift from an edited address.
 */
export const DELIVERY_JOB_STATUS = {
  UNASSIGNED: "unassigned",
  ASSIGNED: "assigned",
  PICKED_UP: "picked_up",
  DELIVERED: "delivered",
  FAILED_ATTEMPT: "failed_attempt",
  RETURNED: "returned",
  CANCELLED: "cancelled",
} as const;

export type DeliveryJobStatus = (typeof DELIVERY_JOB_STATUS)[keyof typeof DELIVERY_JOB_STATUS];

/** A job still open on the board or in a rider's hands — not a final state. */
export const OPEN_DELIVERY_JOB_STATUSES: DeliveryJobStatus[] = [
  DELIVERY_JOB_STATUS.UNASSIGNED,
  DELIVERY_JOB_STATUS.ASSIGNED,
  DELIVERY_JOB_STATUS.PICKED_UP,
  DELIVERY_JOB_STATUS.FAILED_ATTEMPT,
];

export const DELIVERY_FAILURE_REASON = {
  CUSTOMER_UNREACHABLE: "customer_unreachable",
  WRONG_ADDRESS: "wrong_address",
  REFUSED: "refused",
  NOT_ENOUGH_CASH: "not_enough_cash",
  OTHER: "other",
} as const;

export type DeliveryFailureReason =
  (typeof DELIVERY_FAILURE_REASON)[keyof typeof DELIVERY_FAILURE_REASON];

/** Where the delivery pin came from, weakest to strongest. */
export const DESTINATION_SOURCE = {
  /** The customer dropped a pin at checkout, or on a saved address. */
  PIN: "pin",
  /** Located from the typed address (lib/intl/geocoding.ts). */
  GEOCODED: "geocoded",
  /** A dispatcher moved the pin or typed the distance by hand. */
  MANUAL: "manual",
  /** Neither a pin nor a geocode; the plan's distance fallback paid instead. */
  UNRESOLVED: "unresolved",
} as const;

export type DestinationSource = (typeof DESTINATION_SOURCE)[keyof typeof DESTINATION_SOURCE];

export const DISTANCE_SOURCE = {
  ROAD: "road",
  STRAIGHT_LINE: "straight_line",
  MANUAL: "manual",
} as const;

export type DistanceSource = (typeof DISTANCE_SOURCE)[keyof typeof DISTANCE_SOURCE];

/** How urgent a job is: dispatch reads the queue in `dueBy` order, high first. */
export const DELIVERY_JOB_PRIORITY = {
  NORMAL: "normal",
  HIGH: "high",
} as const;

export type DeliveryJobPriority = (typeof DELIVERY_JOB_PRIORITY)[keyof typeof DELIVERY_JOB_PRIORITY];

/** Why a job needs a dispatcher's eye (Delivery v2, PLAN §4.2). */
export const DELIVERY_ATTENTION_REASON = {
  NO_RIDER: "no_rider",
  DECLINED_OUT: "declined_out",
  LATE: "late",
  FAILED_ATTEMPT: "failed_attempt",
  ORDER_CANCELLED: "order_cancelled",
} as const;

export type DeliveryAttentionReason =
  (typeof DELIVERY_ATTENTION_REASON)[keyof typeof DELIVERY_ATTENTION_REASON];

/** How a rider left an offer without taking it. */
export const DELIVERY_DECLINE_REASON = {
  DECLINED: "declined",
  EXPIRED: "expired",
} as const;

export type DeliveryDeclineReason =
  (typeof DELIVERY_DECLINE_REASON)[keyof typeof DELIVERY_DECLINE_REASON];

/** The job is offered to one rider at a time; the offer lapses at `expiresAt`. */
export interface IDeliveryJobOffer {
  riderId: Types.ObjectId;
  offeredAt: Date;
  expiresAt: Date;
  /** 1 for the first rider offered, counting up to `dispatch.maxOfferRounds`. */
  round: number;
}

export interface IDeliveryJobDecline {
  riderId: Types.ObjectId;
  at: Date;
  reason: DeliveryDeclineReason;
}

export interface IDeliveryJobAttention {
  reason: DeliveryAttentionReason;
  since: Date;
}

/** A GeoJSON point, `[lng, lat]`. */
export interface IGeoPoint {
  type: "Point";
  coordinates: [number, number];
}

interface IDeliveryJobDestination {
  lat?: number;
  lng?: number;
  source: DestinationSource;
  /** The address line this was resolved from, kept for the dispatcher's eye. */
  addressText?: string;
}

interface IDeliveryJobAttempt {
  pay?: IExtraDeliveryPay;
  at: Date;
  reason: DeliveryFailureReason;
  note?: string;
  retryAt?: Date;
}

export interface IExtraDeliveryPay {
  amount: number;
  planId?: string;
  planVersion?: string;
  postedAt?: Date;
}

/** Proof of delivery (module spec §5). */
export interface IDeliveryJobProof {
  recipientName?: string;
  note?: string;
  /** Private storage key of the proof photo; opened through short-lived links only. */
  photoKey?: string;
  photoAt?: Date;
  /** Set when a dispatcher confirmed the delivery without the customer's code. */
  otpOverride?: { reason: string; by: Types.ObjectId; at: Date };
}

/** One line of a job's history: append-only, newest last, capped. */
export interface IDeliveryJobEvent {
  at: Date;
  event: string;
  by?: Types.ObjectId;
  note?: string;
}

interface IDeliveryJobPay {
  amount: number;
  currency: string;
  planId?: string;
  /** `Settings.riderPay.plans[].updatedAt` at the time of calculation, so a
   *  later plan edit never changes what an already-paid job shows. */
  planVersion?: string;
  breakdown: { fixed: number; commission: number; distance: number };
  book: LedgerBook;
}

export interface IDeliveryJob {
  active?: boolean;
  returnPay?: IExtraDeliveryPay;
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  orderNumber?: string;
  /** The consignment's own `_id` within `Order.subOrders`. */
  subOrderId: Types.ObjectId;
  subOrderIndex: number;
  vendorId: Types.ObjectId;
  /** Frozen at creation — which book the delivery pay posts to. */
  book: LedgerBook;
  branchId?: Types.ObjectId;
  branchName?: string;
  riderId?: Types.ObjectId;
  status: DeliveryJobStatus;
  destination: IDeliveryJobDestination;
  /**
   * `destination` as GeoJSON (2dsphere), for the dispatch engine's distance
   * queries. Derived from `destination.lat/lng` on every write path (the
   * hooks below), never set by hand.
   */
  point?: IGeoPoint;
  /** Absent reads as "normal". */
  priority?: DeliveryJobPriority;
  /** When the parcel is (or was) ready at the branch. */
  readyAt?: Date;
  /** When the customer should have it: the order's promise, or the store's target minutes. */
  dueBy?: Date;
  /** The offer in flight, while dispatch runs in offer mode. */
  offer?: IDeliveryJobOffer;
  declines?: IDeliveryJobDecline[];
  attention?: IDeliveryJobAttention;
  distanceKm?: number;
  distanceSource?: DistanceSource;
  /** Cash to collect at the door; 0 for a prepaid consignment. */
  amountDue: number;
  currency: string;
  cashCollected?: number;
  /** sha256 of the 4-digit code; never the code itself. */
  otpHash?: string;
  /** An encrypted copy of the code for the customer's order page; removed when the job ends. */
  otpCipher?: EncryptedSecret;
  otpAttempts: number;
  otpLockedUntil?: Date;
  otpResendCount: number;
  otpResendWindowStart?: Date;
  /** The trip (pickup time and attempts made) whose "rider at the door" code reminder went out. */
  otpRemindedFor?: string;
  attempts: IDeliveryJobAttempt[];
  attemptLimit: number;
  proof?: IDeliveryJobProof;
  pay?: IDeliveryJobPay;
  /** The delivery zone the job fell in when it was made (module spec §11). */
  zoneId?: string;
  zoneName?: string;
  /** Cash handed in against this job so far, of `cashCollected` (module spec §6). */
  cashSettled?: number;
  /** A dispatcher confirmed the returned parcel is back at the branch. */
  returnReceivedAt?: Date;
  returnReceivedBy?: Types.ObjectId;
  history: IDeliveryJobEvent[];
  assignedAt?: Date;
  assignedBy?: Types.ObjectId;
  pickedUpAt?: Date;
  deliveredAt?: Date;
  returnedAt?: Date;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DestinationSchema = new Schema<IDeliveryJobDestination>(
  {
    lat: { type: Number, min: -90, max: 90 },
    lng: { type: Number, min: -180, max: 180 },
    source: { type: String, enum: Object.values(DESTINATION_SOURCE), required: true },
    addressText: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false },
);

const GeoPointSchema = new Schema<IGeoPoint>(
  {
    type: { type: String, enum: ["Point"], required: true },
    coordinates: { type: [Number], required: true },
  },
  { _id: false },
);

const OfferSchema = new Schema<IDeliveryJobOffer>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    offeredAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    round: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

const DeclineSchema = new Schema<IDeliveryJobDecline>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    at: { type: Date, required: true, default: Date.now },
    reason: { type: String, enum: Object.values(DELIVERY_DECLINE_REASON), required: true },
  },
  { _id: false },
);

const AttentionSchema = new Schema<IDeliveryJobAttention>(
  {
    reason: { type: String, enum: Object.values(DELIVERY_ATTENTION_REASON), required: true },
    since: { type: Date, required: true, default: Date.now },
  },
  { _id: false },
);

const ExtraPaySchema = new Schema<IExtraDeliveryPay>({ amount: { type: Number, required: true, min: 0 }, planId: String, planVersion: String, postedAt: Date }, { _id: false });

const AttemptSchema = new Schema<IDeliveryJobAttempt>(
  {
    pay: { type: ExtraPaySchema, default: undefined },
    at: { type: Date, required: true, default: Date.now },
    reason: { type: String, enum: Object.values(DELIVERY_FAILURE_REASON), required: true },
    note: { type: String, trim: true, maxlength: 1000 },
    retryAt: { type: Date },
  },
  { _id: false },
);

const PaySchema = new Schema<IDeliveryJobPay>(
  {
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true },
    planId: { type: String },
    planVersion: { type: String },
    breakdown: {
      fixed: { type: Number, default: 0 },
      commission: { type: Number, default: 0 },
      distance: { type: Number, default: 0 },
    },
    book: { type: String, required: true },
  },
  { _id: false },
);

const DeliveryJobSchema = new Schema<IDeliveryJob>(
  {
    active: { type: Boolean, default: true },
    returnPay: { type: ExtraPaySchema, default: undefined },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    orderNumber: { type: String, trim: true },
    subOrderId: { type: Schema.Types.ObjectId, required: true },
    subOrderIndex: { type: Number, required: true, min: 0 },
    vendorId: { type: Schema.Types.ObjectId, ref: "Vendor", required: true },
    book: { type: String, required: true },
    branchId: { type: Schema.Types.ObjectId, ref: "InventoryLocation" },
    branchName: { type: String, trim: true },
    riderId: { type: Schema.Types.ObjectId, ref: "User" },
    status: {
      type: String,
      enum: Object.values(DELIVERY_JOB_STATUS),
      default: DELIVERY_JOB_STATUS.UNASSIGNED,
      required: true,
    },
    destination: { type: DestinationSchema, required: true },
    point: { type: GeoPointSchema },
    priority: { type: String, enum: Object.values(DELIVERY_JOB_PRIORITY) },
    readyAt: { type: Date },
    dueBy: { type: Date },
    offer: { type: OfferSchema },
    declines: { type: [DeclineSchema], default: undefined },
    attention: { type: AttentionSchema },
    distanceKm: { type: Number, min: 0 },
    distanceSource: { type: String, enum: Object.values(DISTANCE_SOURCE) },
    amountDue: { type: Number, required: true, min: 0, default: 0 },
    currency: { type: String, required: true },
    cashCollected: { type: Number, min: 0 },
    otpHash: { type: String, select: false },
    otpCipher: {
      type: new Schema(
        {
          version: { type: Number, enum: [1], required: true },
          algorithm: { type: String, enum: ["aes-256-gcm"], required: true },
          iv: { type: String, required: true },
          ciphertext: { type: String, required: true },
          authTag: { type: String, required: true },
        },
        { _id: false },
      ),
      select: false,
    },
    otpAttempts: { type: Number, default: 0 },
    otpLockedUntil: { type: Date },
    otpResendCount: { type: Number, default: 0 },
    otpResendWindowStart: { type: Date },
    otpRemindedFor: { type: String },
    attempts: { type: [AttemptSchema], default: [] },
    attemptLimit: { type: Number, required: true, default: 2 },
    proof: {
      recipientName: { type: String, trim: true, maxlength: 200 },
      note: { type: String, trim: true, maxlength: 1000 },
      photoKey: { type: String, select: false },
      photoAt: { type: Date },
      otpOverride: {
        reason: { type: String, trim: true, maxlength: 1000 },
        by: { type: Schema.Types.ObjectId, ref: "User" },
        at: { type: Date },
      },
    },
    pay: { type: PaySchema },
    zoneId: { type: String },
    zoneName: { type: String, trim: true, maxlength: 100 },
    cashSettled: { type: Number, min: 0, default: 0 },
    returnReceivedAt: { type: Date },
    returnReceivedBy: { type: Schema.Types.ObjectId, ref: "User" },
    history: {
      type: [
        new Schema(
          {
            at: { type: Date, required: true, default: Date.now },
            event: { type: String, required: true, maxlength: 40 },
            by: { type: Schema.Types.ObjectId, ref: "User" },
            note: { type: String, trim: true, maxlength: 1000 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    assignedAt: { type: Date },
    assignedBy: { type: Schema.Types.ObjectId, ref: "User" },
    pickedUpAt: { type: Date },
    deliveredAt: { type: Date },
    returnedAt: { type: Date },
    cancelledAt: { type: Date },
  },
  { timestamps: true },
);

// A received return can start a new dispatch without deleting its history.
// Returned parcels remain active until someone receives them at the branch.
DeliveryJobSchema.index({ orderId: 1, subOrderId: 1 }, { name: "one_active_delivery_per_consignment", unique: true, partialFilterExpression: { active: true } });
// The Rider app's "my jobs" list and dispatch's "eligible riders" scan.
DeliveryJobSchema.index({ riderId: 1, status: 1, createdAt: -1 });
// The dispatch board: unassigned jobs by branch.
DeliveryJobSchema.index({ status: 1, branchId: 1, createdAt: 1 });

// Delivery v2: nearest-job queries, and the queue read in due-time order.
DeliveryJobSchema.index({ point: "2dsphere" });
DeliveryJobSchema.index({ status: 1, branchId: 1, dueBy: 1 });
// Offers (offer mode): the engine's expiry sweep and its "who holds a live offer" read, and the
// rider's own "my offers" poll. Partial, so each holds only the jobs that carry an offer.
DeliveryJobSchema.index(
  { status: 1, "offer.expiresAt": 1 },
  { partialFilterExpression: { "offer.expiresAt": { $exists: true } } },
);
DeliveryJobSchema.index(
  { "offer.riderId": 1, "offer.expiresAt": 1 },
  { partialFilterExpression: { "offer.riderId": { $exists: true } } },
);

/** The GeoJSON point of a destination, or undefined while it has no usable pin. */
export function destinationPoint(lat: unknown, lng: unknown): IGeoPoint | undefined {
  return isUsableLatLng(lat, lng)
    ? { type: "Point", coordinates: [lng as number, lat as number] }
    : undefined;
}

DeliveryJobSchema.pre("validate", function () {
  this.active = OPEN_DELIVERY_JOB_STATUSES.includes(this.status) ||
    (this.status === DELIVERY_JOB_STATUS.RETURNED && !this.returnReceivedAt);
});

// `point` follows `destination` on every path that writes one: a new job (the
// create call) and a dispatcher moving the pin (a `$set` of both coordinates).
DeliveryJobSchema.pre("validate", function () {
  if (!this.isNew && !this.isModified("destination")) return;
  const point = destinationPoint(this.destination?.lat, this.destination?.lng);
  if (point) this.point = point;
  else this.set("point", undefined);
});

/**
 * Keeps `point` with `destination` when an update moves the pin: a `$set` of
 * both coordinates also sets the point (or removes it for an unusable pair).
 */
export function mirrorDestinationPoint(update: {
  $set?: Record<string, unknown>;
  $unset?: Record<string, unknown>;
} | null | undefined): void {
  const set = update?.$set;
  if (!update || !set || !("destination.lat" in set) || !("destination.lng" in set)) return;
  const point = destinationPoint(set["destination.lat"], set["destination.lng"]);
  if (point) set.point = point;
  else update.$unset = { ...update.$unset, point: "" };
}

DeliveryJobSchema.pre("findOneAndUpdate", function () {
  mirrorDestinationPoint(this.getUpdate() as Parameters<typeof mirrorDestinationPoint>[0]);
});

export const DeliveryJob =
  models.DeliveryJob || model<IDeliveryJob>("DeliveryJob", DeliveryJobSchema);
