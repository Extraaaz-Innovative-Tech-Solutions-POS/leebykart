import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";

const { Schema, models, model } = mongoose;

export const NETWORK_ORDER_STATUSES = [
  "received",
  "allocated",
  "shipped",
  "delivered",
  "ndr",
  "rto_in_transit",
  "rto_delivered",
  "cancelled",
  "refunded",
] as const;
export type NetworkOrderStatus = (typeof NETWORK_ORDER_STATUSES)[number];

const LineSchema = new Schema(
  {
    listingId: { type: Schema.Types.ObjectId, ref: "NetworkListing" },
    productId: { type: Schema.Types.ObjectId, ref: "Product" },
    variantId: { type: String },
    sku: { type: String },
    title: { type: String, required: true },
    hsn: { type: String },
    quantity: { type: Number, required: true, min: 1 },
    unitPricePaise: { type: Number, required: true, min: 0 },
    supplierUnitCostPaise: { type: Number, required: true, min: 0 },
    gstRateBp: { type: Number, required: true, min: 0 },
    weightGrams: { type: Number, default: 500 },
    supplierVendorId: { type: String, required: true },
    categoryIds: [{ type: String }],
    /** The rates this line was split at (a supplier or category rate can differ from the order's). */
    rates: { platformBp: Number, franchiseBp: Number, distributorBp: Number },
    /** The warehouse allocation picked (FR-20). */
    locationId: { type: String, default: null },
    shipmentIndex: { type: Number, default: null },
  },
  { _id: false },
);

const TrackingEventSchema = new Schema(
  { at: { type: Date, default: Date.now }, status: String, location: String, raw: String },
  { _id: false },
);

const ShipmentSchema = new Schema(
  {
    supplierVendorId: { type: String, required: true },
    locationId: { type: String },
    pickupPincode: { type: String },
    lineIndexes: [{ type: Number }],
    weightGrams: { type: Number },
    carrier: { type: String },
    carrierService: { type: String },
    awb: { type: String, index: true },
    labelUrl: { type: String },
    trackingUrl: { type: String },
    status: { type: String, default: "pending" },
    rateQuotedPaise: { type: Number },
    codPaise: { type: Number, default: 0 },
    remittedPaise: { type: Number, default: 0 },
    remittedAt: { type: Date },
    remittanceRef: { type: String },
    shippedAt: { type: Date },
    deliveredAt: { type: Date },
    rtoAt: { type: Date },
    restockedAt: { type: Date },
    /** What a half-finished label purchase left behind, so a retry resumes instead of booking twice. */
    resume: { type: Schema.Types.Mixed },
    lastError: { type: String },
    events: [TrackingEventSchema],
  },
  { _id: true },
);

const NdrSchema = new Schema(
  {
    at: { type: Date, default: Date.now },
    reason: { type: String },
    attempt: { type: Number, default: 1 },
    action: { type: String, enum: ["open", "reattempt", "contacted", "escalated", "rto", "resolved"], default: "open" },
    note: { type: String },
    by: { type: String },
    escalatedTo: { type: String },
  },
  { _id: true },
);

const TimelineSchema = new Schema(
  {
    at: { type: Date, default: Date.now },
    type: { type: String, required: true },
    message: { type: String, required: true },
    by: { type: String },
  },
  { _id: false },
);

/**
 * A network sale: the order of record for WooCommerce and Shopify orders, and
 * a mirror of storefront orders placed with network sellers. Money is paise;
 * `split` is the waterfall snapshot the ledger was posted from.
 */
const NetworkOrderSchema = new Schema(
  {
    number: { type: String, unique: true },
    source: { type: String, enum: ["storefront", "woocommerce", "shopify", "manual"], required: true },
    connectionId: { type: Schema.Types.ObjectId, ref: "StoreConnection" },
    externalId: { type: String },
    externalNumber: { type: String },
    storeOrderId: { type: Schema.Types.ObjectId, ref: "Order" },
    sellerVendorId: { type: String, required: true, index: true },
    supplierVendorIds: [{ type: String, index: true }],
    orgPath: [{ type: String, index: true }],
    franchiseId: { type: String, default: null },
    distributorId: { type: String, default: null },
    customer: {
      name: { type: String },
      email: { type: String },
      phone: { type: String },
      address: {
        line1: String,
        line2: String,
        city: String,
        state: String,
        pincode: String,
        country: { type: String, default: "IN" },
      },
    },
    payment: { type: String, enum: ["prepaid", "cod"], required: true },
    lines: { type: [LineSchema], required: true },
    shippingPaise: { type: Number, default: 0 },
    totalPaise: { type: Number, required: true },
    commissionPlanId: { type: Schema.Types.ObjectId, ref: "NetworkCommissionPlan" },
    rates: { platformBp: Number, franchiseBp: Number, distributorBp: Number },
    split: { type: Schema.Types.Mixed },
    status: { type: String, enum: NETWORK_ORDER_STATUSES, default: "received", index: true },
    postedAt: { type: Date },
    reversedAt: { type: Date },
    /** Refunds already reversed in the ledger, so a later partial refund reverses only the difference. */
    refundedPaise: { type: Number, default: 0 },
    invoiceNumber: { type: String },
    rtoScore: { type: Number },
    rtoScoreOverridden: { type: Boolean, default: false },
    rtoReasons: [{ type: String }],
    /** Why the order is held out of the ledger (a suspended branch, a price under cost); cleared when resolved. */
    exception: { type: String, default: null },
    shipments: [ShipmentSchema],
    ndr: [NdrSchema],
    timeline: [TimelineSchema],
    writeBack: {
      trackingPushedAt: Date,
      lastError: String,
    },
  },
  { timestamps: true },
);

NetworkOrderSchema.index({ connectionId: 1, externalId: 1 }, { unique: true, partialFilterExpression: { externalId: { $type: "string" } } });
NetworkOrderSchema.index(
  { storeOrderId: 1, sellerVendorId: 1 },
  { unique: true, partialFilterExpression: { storeOrderId: { $type: "objectId" } } },
);
NetworkOrderSchema.index({ status: 1, createdAt: -1 });

export type NetworkOrderRecord = InferSchemaType<typeof NetworkOrderSchema> & { _id: mongoose.Types.ObjectId; createdAt: Date };

export const NetworkOrder = (models.NetworkOrder || model("NetworkOrder", NetworkOrderSchema)) as Model<NetworkOrderRecord>;
