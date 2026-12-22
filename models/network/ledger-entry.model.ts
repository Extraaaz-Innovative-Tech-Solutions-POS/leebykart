import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";
import { LEDGER_ACCOUNTS } from "@/lib/finance/accounts";

const { Schema, models, model } = mongoose;

const PartySchema = new Schema(
  {
    kind: { type: String, enum: ["supplier", "franchise", "distributor", "seller", "platform"], required: true },
    id: { type: String, default: null },
  },
  { _id: false },
);

/**
 * The network sub-ledger: one double-entry posting per row, in integer paise.
 *
 * `key` is unique, so a replayed webhook, a retried job, or a double click
 * writes nothing the second time. Rows are never edited; a refund or RTO is
 * a new reversing row. `availableAt` is when a credit leaves the hold
 * (settlement cycle and RTO window, CM-9).
 */
const NetworkLedgerEntrySchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    date: { type: Date, default: Date.now, index: true },
    debit: { type: String, enum: LEDGER_ACCOUNTS, required: true },
    credit: { type: String, enum: LEDGER_ACCOUNTS, required: true },
    amountPaise: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: "amountPaise must be whole paise" },
    },
    party: { type: PartySchema, required: true },
    counterparty: { type: PartySchema, default: undefined },
    event: { type: String, required: true, index: true },
    note: { type: String },
    /** Ancestors of the party's organisation plus the organisation, for tree scoping. */
    orgPath: [{ type: String, index: true }],
    sellerVendorId: { type: String, index: true },
    supplierVendorIds: [{ type: String }],
    networkOrderId: { type: Schema.Types.ObjectId, ref: "NetworkOrder", index: true },
    withdrawalId: { type: Schema.Types.ObjectId, ref: "NetworkWithdrawal" },
    commissionPlanId: { type: Schema.Types.ObjectId, ref: "NetworkCommissionPlan" },
    availableAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

NetworkLedgerEntrySchema.index({ "party.kind": 1, "party.id": 1, date: -1 });
NetworkLedgerEntrySchema.index({ "counterparty.kind": 1, "counterparty.id": 1 }, { sparse: true });

export type NetworkLedgerEntryRecord = InferSchemaType<typeof NetworkLedgerEntrySchema> & { _id: mongoose.Types.ObjectId };

export const NetworkLedgerEntry = (models.NetworkLedgerEntry ||
  model("NetworkLedgerEntry", NetworkLedgerEntrySchema)) as Model<NetworkLedgerEntryRecord>;
