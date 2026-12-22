import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * Loyalty points a customer can spend: one lot for each time points became
 * available, with what is left of it and, when the programme sets one, the day
 * it expires.
 *
 * The same shape as a store credit lot (models/store-credit.model.ts), and for
 * the same reasons. A spend takes from the lot that expires first; every lot
 * moves only by a conditional `$inc`, so none goes below nothing and two
 * checkouts cannot spend the same points. The profile's `loyaltyPoints` is a
 * cache of what its live lots hold, for lists and totals; the lots are the
 * truth. Points still waiting for their order's hold are not lots: they live on
 * the order (`loyalty`) and in the ledger until they are released.
 *
 * The ledger (`LoyaltyTransaction`) says what happened and why; a lot says what
 * is left of one grant. See lib/loyalty/lots.ts.
 */
export const LOYALTY_LOT_SOURCES = [
  /** An order's points, released once its hold cleared. */
  "order",
  /** A referral reward paid in points. */
  "referral",
  /** Given by hand. */
  "adjustment",
  /** The balance a customer already had when lots were introduced. */
  "opening",
  /** Points put back: a refund the gateway rejected, spent points returned. */
  "restore",
] as const;
export type LoyaltyLotSource = (typeof LOYALTY_LOT_SOURCES)[number];

export interface ILoyaltyLot {
  _id: mongoose.Types.ObjectId;
  profileId: mongoose.Types.ObjectId;
  /** What the lot was granted with; `remaining` never exceeds it. */
  points: number;
  /** What is left to spend. */
  remaining: number;
  source: LoyaltyLotSource;
  orderId?: mongoose.Types.ObjectId;
  referralId?: mongoose.Types.ObjectId;
  /** When the rest expires; absent, it never does. */
  expiresAt?: Date | null;
  /** When what was left expired and came off the balance. */
  expiredAt?: Date | null;
  /** When the owner was told the lot was about to end. */
  reminderSentAt?: Date | null;
  /** One lot per grant, whatever retries it. */
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const LoyaltyLotSchema = new Schema<ILoyaltyLot>(
  {
    profileId: { type: Schema.Types.ObjectId, ref: "CustomerProfile", required: true },
    points: { type: Number, required: true, min: 1 },
    remaining: { type: Number, required: true, min: 0 },
    source: { type: String, enum: LOYALTY_LOT_SOURCES, required: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order" },
    referralId: { type: Schema.Types.ObjectId, ref: "Referral" },
    expiresAt: { type: Date, default: undefined },
    expiredAt: { type: Date, default: undefined },
    reminderSentAt: { type: Date, default: undefined },
    idempotencyKey: { type: String, required: true, trim: true },
  },
  { timestamps: true },
);
LoyaltyLotSchema.index({ idempotencyKey: 1 }, { unique: true });
// The lots a spend takes from, soonest to expire first.
LoyaltyLotSchema.index({ profileId: 1, remaining: 1, expiresAt: 1, createdAt: 1 });
LoyaltyLotSchema.index({ orderId: 1 }, { sparse: true });
// The expiry sweep, when a programme sets an expiry.
LoyaltyLotSchema.index({ expiresAt: 1, remaining: 1 }, { sparse: true });

export const LoyaltyLot =
  models.LoyaltyLot || model<ILoyaltyLot>("LoyaltyLot", LoyaltyLotSchema);
