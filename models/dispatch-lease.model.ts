import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * A Mongo lease so one dispatch run works a branch at a time (PLAN §4.2): the
 * serverless host may start several, and two engines offering the same queue
 * would double-offer. `_id` is the branch id, or `global` for a run over all
 * branches. A run takes the lease with a conditional upsert, and an expired
 * one is free for the next (the TTL index also removes it).
 */
export interface IDispatchLease {
  _id: string;
  holder: string;
  expiresAt: Date;
}

const DispatchLeaseSchema = new Schema<IDispatchLease>(
  {
    _id: { type: String, required: true },
    holder: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: false },
);

DispatchLeaseSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const DispatchLease =
  models.DispatchLease || model<IDispatchLease>("DispatchLease", DispatchLeaseSchema);
