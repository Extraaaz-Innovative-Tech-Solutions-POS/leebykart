import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";

const { Schema, models, model } = mongoose;

const RateSchema = {
  platformBp: { type: Number, min: 0, max: 10000 },
  franchiseBp: { type: Number, min: 0, max: 10000 },
  distributorBp: { type: Number, min: 0, max: 10000 },
};

const BandSchema = new Schema(
  { minBp: { type: Number, required: true }, maxBp: { type: Number, required: true } },
  { _id: false },
);

/**
 * A commission plan version (CM-1). Versions of one plan share `planKey`;
 * activating a version retires the one before it, and orders snapshot the
 * version they were split with, so history never changes under them.
 */
const CommissionPlanSchema = new Schema(
  {
    planKey: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    version: { type: Number, required: true, default: 1 },
    status: { type: String, enum: ["draft", "active", "retired"], default: "draft", index: true },
    type: { type: String, enum: ["percent", "slab", "category"], default: "percent" },
    base: {
      platformBp: { type: Number, required: true, min: 0, max: 10000 },
      franchiseBp: { type: Number, required: true, min: 0, max: 10000 },
      distributorBp: { type: Number, required: true, min: 0, max: 10000 },
    },
    slabs: [new Schema({ minPaise: { type: Number, required: true, min: 0 }, ...RateSchema }, { _id: false })],
    categories: [new Schema({ categoryId: { type: String, required: true }, ...RateSchema }, { _id: false })],
    suppliers: [new Schema({ supplierVendorId: { type: String, required: true }, ...RateSchema }, { _id: false })],
    bands: {
      franchise: { type: BandSchema, required: true },
      distributor: { type: BandSchema, required: true },
    },
    notes: { type: String, trim: true },
    activatedAt: { type: Date },
    retiredAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    activatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

CommissionPlanSchema.index({ planKey: 1, version: 1 }, { unique: true });

export type CommissionPlanRecord = InferSchemaType<typeof CommissionPlanSchema> & { _id: mongoose.Types.ObjectId };

export const NetworkCommissionPlan = (models.NetworkCommissionPlan ||
  model("NetworkCommissionPlan", CommissionPlanSchema)) as Model<CommissionPlanRecord>;
