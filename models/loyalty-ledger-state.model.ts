import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * Where the books stand on loyalty points: one document, `_id: "liability"`.
 *
 * `liabilityFrom` is the day the store ran the opening
 * (`lib/finance/loyalty-liability.ts`). From then on the books carry points
 * shoppers hold as a liability; before it, and for a store that never runs it,
 * points are costed when they are spent. It is set once and never moved — a
 * sale or a refund is judged against it by its own date — which is why it lives
 * here, away from the settings an admin edits, where a form round-trip could
 * rewrite it.
 */
interface ILoyaltyLedgerState {
  _id: string;
  liabilityFrom?: Date;
}

const LoyaltyLedgerStateSchema = new Schema<ILoyaltyLedgerState>(
  {
    _id: { type: String, required: true },
    liabilityFrom: { type: Date },
  },
  { timestamps: true, versionKey: false },
);

export const LoyaltyLedgerState =
  models.LoyaltyLedgerState ||
  model<ILoyaltyLedgerState>("LoyaltyLedgerState", LoyaltyLedgerStateSchema);
