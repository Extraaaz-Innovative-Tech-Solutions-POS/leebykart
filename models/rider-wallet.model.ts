import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A rider's two wallet balances (module spec §8): `earnings` is what the
 * store owes the rider, `cashHeld` is what the rider owes the store. Net
 * position is `earnings - cashHeld`.
 *
 * A CACHE, not the ledger: `RiderWalletEntry` is append-only and is the
 * source of truth, the same way `models/store-credit.model.ts`'s
 * `StoreCreditAccount.balance` documents itself as a cache over its lots. Both
 * fields are written in the same transaction as the entry that moves them
 * (lib/delivery/wallet.ts), so in the ordinary case they already agree; a
 * reconciliation that re-derives them from entries is follow-up work, the same
 * as the finance ledger's own daily reconciliation.
 */
export interface IRiderWallet {
  _id: Types.ObjectId;
  riderId: Types.ObjectId;
  earnings: number;
  /**
   * `earnings` split by the finance book the pay belongs to (module spec §8):
   * the store's own, and the marketplace's. Their sum is `earnings`; each
   * equals what the ledger holds for this rider in that book's Rider payable.
   */
  earningsByBook: { own: number; marketplace: number };
  cashHeld: number;
  currency: string;
  createdAt: Date;
  updatedAt: Date;
}

const RiderWalletSchema = new Schema<IRiderWallet>(
  {
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    earnings: { type: Number, required: true, default: 0 },
    earningsByBook: {
      own: { type: Number, required: true, default: 0 },
      marketplace: { type: Number, required: true, default: 0 },
    },
    cashHeld: { type: Number, required: true, default: 0 },
    currency: { type: String, required: true },
  },
  { timestamps: true },
);

export const RiderWallet =
  models.RiderWallet || model<IRiderWallet>("RiderWallet", RiderWalletSchema);
