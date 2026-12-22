import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A log of every loyalty point movement, one row per event — the same shape
 * as `StoreCreditTransaction`: the profile's `pendingLoyaltyPoints` /
 * `loyaltyPoints` / `lifetimePoints` are a cache of what these rows sum to,
 * these rows are the truth.
 */
export const LOYALTY_TRANSACTION_KINDS = [
  /** An order was paid: points go to `pendingLoyaltyPoints`. */
  "order_pending",
  /** An order's reward hold cleared: pending points become available. */
  "order_release",
  /** An order's refunds changed how many of its points should stand. */
  "order_reverse",
  /** A referral reward paid in points (P2-3). */
  "referral",
  /** A manual adjustment. */
  "adjustment",
  /**
   * Lots were introduced under a balance the customer already held: one lot
   * now backs it. The balance itself does not move.
   */
  "opening",
  /** Points spent on an order: out of the lots, held while it is paid for. */
  "redemption",
  /** A hold given back — its checkout failed or was left: the points return. */
  "redemption_release",
  /** Points put back because the order they paid for was refunded. */
  "redemption_restore",
  /** A lot ran past its end date: what was left of it comes off the balance. */
  "expiry",
] as const;
export type LoyaltyTransactionKind = (typeof LOYALTY_TRANSACTION_KINDS)[number];

export const LOYALTY_TRANSACTION_STATES = ["pending", "available"] as const;
export type LoyaltyTransactionState = (typeof LOYALTY_TRANSACTION_STATES)[number];

export interface ILoyaltyTransaction {
  _id: mongoose.Types.ObjectId;
  customerProfileId: mongoose.Types.ObjectId;
  kind: LoyaltyTransactionKind;
  /** Signed: negative on a reversal that takes points back. */
  points: number;
  state: LoyaltyTransactionState;
  /** Whether `points` counts toward `lifetimePoints` (and so the tier). */
  countsTowardTier: boolean;
  /**
   * What the row did to each of the profile's balances, written down rather
   * than left to be worked out from `kind` and `state`. A release moves points
   * out of pending and into available in one row, and a grant that repays debt
   * is worth more than it adds: with the figures on the row, the balances can
   * be replayed from the ledger and checked against the profile. Absent on rows
   * written before they were recorded — see `bucketDeltasOf`.
   */
  pendingDelta?: number;
  availableDelta?: number;
  tierDelta?: number;
  debtDelta?: number;
  /**
   * The lots the row touched: the lot a grant made, or the lots a spend or a
   * clawback took from.
   */
  lots?: Array<{ lotId: mongoose.Types.ObjectId; points: number }>;
  orderId?: mongoose.Types.ObjectId;
  referralId?: mongoose.Types.ObjectId;
  note?: string;
  /** Who made a manual adjustment. */
  actorId?: mongoose.Types.ObjectId;
  /** One write per event, whatever retries it. */
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const LoyaltyTransactionSchema = new Schema<ILoyaltyTransaction>(
  {
    customerProfileId: {
      type: Schema.Types.ObjectId,
      ref: "CustomerProfile",
      required: true,
    },
    kind: { type: String, enum: LOYALTY_TRANSACTION_KINDS, required: true },
    points: { type: Number, required: true },
    state: { type: String, enum: LOYALTY_TRANSACTION_STATES, required: true },
    countsTowardTier: { type: Boolean, required: true, default: true },
    pendingDelta: { type: Number },
    availableDelta: { type: Number },
    tierDelta: { type: Number },
    debtDelta: { type: Number },
    lots: {
      type: [
        new Schema(
          {
            lotId: { type: Schema.Types.ObjectId, ref: "LoyaltyLot", required: true },
            points: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      default: undefined,
    },
    orderId: { type: Schema.Types.ObjectId, ref: "Order" },
    referralId: { type: Schema.Types.ObjectId, ref: "Referral" },
    note: { type: String, trim: true, maxlength: 500 },
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    idempotencyKey: { type: String, required: true, trim: true },
  },
  { timestamps: true },
);
LoyaltyTransactionSchema.index({ idempotencyKey: 1 }, { unique: true });
LoyaltyTransactionSchema.index({ customerProfileId: 1, createdAt: -1 });
LoyaltyTransactionSchema.index({ orderId: 1, kind: 1 });
// The tier sweep: rows that have just left the tier window, across customers.
LoyaltyTransactionSchema.index({ createdAt: 1 });

export const LoyaltyTransaction =
  models.LoyaltyTransaction ||
  model<ILoyaltyTransaction>("LoyaltyTransaction", LoyaltyTransactionSchema);
