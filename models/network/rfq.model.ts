import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";
import { MILESTONE_STAGES, RFQ_STATUSES } from "@/lib/extraaaz/rfq-rules";

const { Schema, models, model } = mongoose;

const PartySchema = new Schema(
  {
    kind: { type: String, enum: ["seller", "franchise", "distributor", "platform"], required: true },
    id: { type: String, default: null },
  },
  { _id: false },
);

const QuoteSchema = new Schema(
  {
    supplierVendorId: { type: String, required: true },
    bands: [
      new Schema(
        { minQuantity: { type: Number, required: true }, unitPricePaise: { type: Number, required: true } },
        { _id: false },
      ),
    ],
    leadDays: { type: Number, required: true },
    samplePricePaise: { type: Number, default: 0 },
    notes: { type: String, maxlength: 2000 },
    submittedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

/**
 * A manufacturing request for quote (FR-33–FR-38). Separate from the
 * shopper's QuoteRequest: different people, different steps.
 */
const NetworkRfqSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    requester: { type: PartySchema, required: true },
    requestedBy: { type: String, required: true },
    /** The requester's organisation path, for tree scoping. */
    orgPath: [{ type: String, index: true }],
    sellerVendorId: { type: String, index: true },
    title: { type: String, required: true, maxlength: 160 },
    description: { type: String, maxlength: 5000 },
    techPackUrl: { type: String },
    photos: [{ type: String }],
    quantity: { type: Number, required: true, min: 1 },
    branding: {
      logo: { type: Boolean, default: false },
      labels: { type: Boolean, default: false },
      packaging: { type: Boolean, default: false },
      notes: { type: String, maxlength: 1000 },
    },
    targetDate: { type: Date },
    status: { type: String, enum: RFQ_STATUSES, default: "open", index: true },
    invitedSupplierIds: [{ type: String, index: true }],
    quotes: [QuoteSchema],
    selectedSupplierId: { type: String, default: null },
    sample: {
      status: { type: String, enum: ["requested", "approved", "rejected"], default: undefined },
      pricePaise: { type: Number },
      requestedAt: { type: Date },
      decidedAt: { type: Date },
      note: { type: String },
      chargePaise: { type: Number, default: 0 },
    },
    po: {
      number: { type: String },
      supplierVendorId: { type: String },
      unitPricePaise: { type: Number },
      quantity: { type: Number },
      totalPaise: { type: Number },
      deliveryDate: { type: Date },
      lockedAt: { type: Date },
      advancePaise: { type: Number, default: 0 },
      advancePaidAt: { type: Date },
      advanceMethod: { type: String, enum: ["wallet", "gateway"] },
      advanceRef: { type: String },
    },
    milestones: [
      new Schema(
        {
          stage: { type: String, enum: MILESTONE_STAGES, required: true },
          done: { type: Boolean, default: false },
          at: { type: Date },
          note: { type: String, maxlength: 500 },
        },
        { _id: false },
      ),
    ],
    qc: {
      result: { type: String, enum: ["pass", "fail", "rework"] },
      checklist: [new Schema({ item: String, ok: Boolean }, { _id: false })],
      note: { type: String },
      at: { type: Date },
      by: { type: String },
    },
    dispatch: {
      courier: { type: String },
      awb: { type: String },
      at: { type: Date },
      address: { type: String },
    },
    aiDraft: {
      spec: { type: String },
      generatedAt: { type: Date },
    },
    timeline: [
      new Schema(
        { at: { type: Date, default: Date.now }, by: String, event: String, note: String },
        { _id: false },
      ),
    ],
  },
  { timestamps: true },
);

NetworkRfqSchema.index({ status: 1, createdAt: -1 });

export type NetworkRfqRecord = InferSchemaType<typeof NetworkRfqSchema> & {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const NetworkRfq = (models.NetworkRfq || model("NetworkRfq", NetworkRfqSchema)) as Model<NetworkRfqRecord>;
