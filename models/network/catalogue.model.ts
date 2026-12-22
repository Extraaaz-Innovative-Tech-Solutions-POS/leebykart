import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";

const { Schema, models, model } = mongoose;

/**
 * A supplier product offered to the network (FR-7, FR-8). The Storify
 * product stays the supplier's, with its stock on the supplier's locations
 * (FR-10); this row adds the network terms: base price, GST, the floor a
 * seller cannot price under, and who may see it.
 */
const CatalogueItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true, unique: true },
    supplierVendorId: { type: String, required: true, index: true },
    /** GST exclusive, per unit. */
    basePricePaise: { type: Number, required: true, min: 0 },
    gstRateBp: { type: Number, required: true, min: 0, max: 2800 },
    hsn: { type: String, trim: true },
    /** GST inclusive: the lowest a seller may sell at (FR-9). */
    floorPaise: { type: Number, required: true, min: 0 },
    /** Optional ceiling (MRP), GST inclusive. */
    ceilingPaise: { type: Number, default: null },
    categoryIds: [{ type: String, index: true }],
    visibility: {
      mode: { type: String, enum: ["all", "only", "except"], default: "all" },
      organisationIds: [{ type: String }],
    },
    active: { type: Boolean, default: true, index: true },
    weightGrams: { type: Number, default: 500 },
  },
  { timestamps: true },
);

export type CatalogueItemRecord = InferSchemaType<typeof CatalogueItemSchema> & { _id: mongoose.Types.ObjectId };
export const NetworkCatalogueItem = (models.NetworkCatalogueItem ||
  model("NetworkCatalogueItem", CatalogueItemSchema)) as Model<CatalogueItemRecord>;

const ExternalRefSchema = new Schema(
  {
    connectionId: { type: Schema.Types.ObjectId, ref: "StoreConnection", required: true },
    platform: { type: String, enum: ["woocommerce", "shopify"], required: true },
    externalProductId: { type: String },
    externalVariantId: { type: String },
    inventoryItemId: { type: String },
    pushedAt: { type: Date },
    lastError: { type: String },
  },
  { _id: false },
);

/** A seller's listing of a catalogue item: only the seller's price is theirs (FR-9). */
const ListingSchema = new Schema(
  {
    sellerVendorId: { type: String, required: true, index: true },
    orgPath: [{ type: String, index: true }],
    catalogueItemId: { type: Schema.Types.ObjectId, ref: "NetworkCatalogueItem", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    supplierVendorId: { type: String, required: true },
    /** GST inclusive, per unit. */
    pricePaise: { type: Number, required: true, min: 0 },
    title: { type: String, trim: true },
    description: { type: String },
    status: { type: String, enum: ["draft", "published", "paused"], default: "draft", index: true },
    channels: {
      storefront: { type: Boolean, default: false },
    },
    /** The seller-owned Storify product a storefront listing sells through. */
    storefrontProductId: { type: Schema.Types.ObjectId, ref: "Product", default: null, index: true },
    externalRefs: [ExternalRefSchema],
    publishedAt: { type: Date },
  },
  { timestamps: true },
);
ListingSchema.index({ sellerVendorId: 1, catalogueItemId: 1 }, { unique: true });
ListingSchema.index({ "externalRefs.connectionId": 1, "externalRefs.externalProductId": 1 });

export type ListingRecord = InferSchemaType<typeof ListingSchema> & { _id: mongoose.Types.ObjectId };
export const NetworkListing = (models.NetworkListing || model("NetworkListing", ListingSchema)) as Model<ListingRecord>;

/** A product a seller wants that nobody lists yet (FR-12): the owner's sourcing queue. */
const UnlistedRequestSchema = new Schema(
  {
    requesterVendorId: { type: String, index: true },
    requesterOrganisationId: { type: String },
    orgPath: [{ type: String, index: true }],
    title: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    imageUrl: { type: String, trim: true },
    categoryId: { type: String },
    targetPricePaise: { type: Number, min: 0 },
    quantity: { type: Number, min: 1, default: 1 },
    status: { type: String, enum: ["open", "sourcing", "matched", "rejected"], default: "open", index: true },
    candidates: [
      new Schema(
        { supplierVendorId: String, name: String, score: Number, reason: String, source: { type: String, enum: ["ai", "rule", "manual"] } },
        { _id: false },
      ),
    ],
    chosenSupplierVendorId: { type: String },
    catalogueItemId: { type: Schema.Types.ObjectId, ref: "NetworkCatalogueItem" },
    note: { type: String },
    decidedBy: { type: String },
  },
  { timestamps: true },
);

export type UnlistedRequestRecord = InferSchemaType<typeof UnlistedRequestSchema> & { _id: mongoose.Types.ObjectId };
export const NetworkUnlistedRequest = (models.NetworkUnlistedRequest ||
  model("NetworkUnlistedRequest", UnlistedRequestSchema)) as Model<UnlistedRequestRecord>;
