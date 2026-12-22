import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";

const { Schema, models, model } = mongoose;

const EncryptedSchema = new Schema(
  { version: Number, algorithm: String, iv: String, ciphertext: String, authTag: String },
  { _id: false },
);

/**
 * A seller's WooCommerce or Shopify store (FR-13, FR-14). Credentials are
 * sealed with NETWORK_ENCRYPTION_KEY and never leave the server.
 */
const StoreConnectionSchema = new Schema(
  {
    sellerVendorId: { type: String, required: true, index: true },
    orgPath: [{ type: String, index: true }],
    platform: { type: String, enum: ["woocommerce", "shopify"], required: true },
    /** Woo: the site's https origin. Shopify: `{shop}.myshopify.com`. */
    shopDomain: { type: String, required: true, lowercase: true, trim: true },
    name: { type: String, trim: true },
    status: { type: String, enum: ["pending", "active", "error", "disconnected"], default: "pending", index: true },
    credentials: {
      /** Woo consumer key and secret, or the Shopify access token. */
      key: { type: EncryptedSchema, default: undefined },
      secret: { type: EncryptedSchema, default: undefined },
      refreshToken: { type: EncryptedSchema, default: undefined },
      expiresAt: { type: Date },
      refreshExpiresAt: { type: Date },
      scopes: { type: String },
    },
    /** Signs Woo webhooks (the plugin and the REST-registered hooks use it). */
    webhookSecret: { type: EncryptedSchema, default: undefined },
    /** Shopify OAuth state, single use. */
    oauthState: { type: String, select: false },
    primaryLocationId: { type: String },
    webhookIds: [{ type: String }],
    health: {
      lastSuccessAt: { type: Date },
      lastErrorAt: { type: Date },
      lastError: { type: String },
      consecutiveFailures: { type: Number, default: 0 },
      alertedAt: { type: Date },
    },
    installedAt: { type: Date },
    uninstalledAt: { type: Date },
    createdBy: { type: String },
  },
  { timestamps: true },
);
StoreConnectionSchema.index({ platform: 1, shopDomain: 1, sellerVendorId: 1 }, { unique: true });
StoreConnectionSchema.index({ platform: 1, shopDomain: 1 });

export type StoreConnectionRecord = InferSchemaType<typeof StoreConnectionSchema> & { _id: mongoose.Types.ObjectId };
export const StoreConnection = (models.StoreConnection ||
  model("StoreConnection", StoreConnectionSchema)) as Model<StoreConnectionRecord>;

/**
 * Every inbound store webhook, kept once by its idempotency key (FR-15). The
 * receiver stores and answers; the work runs after the response and is
 * retried by the network cron until it succeeds or gives up.
 */
const StoreEventSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    connectionId: { type: Schema.Types.ObjectId, ref: "StoreConnection", index: true },
    platform: { type: String, enum: ["woocommerce", "shopify"], required: true },
    shopDomain: { type: String },
    topic: { type: String, required: true },
    payload: { type: Schema.Types.Mixed },
    status: { type: String, enum: ["received", "processing", "processed", "ignored", "failed"], default: "received", index: true },
    attempts: { type: Number, default: 0 },
    error: { type: String },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    processedAt: { type: Date },
    networkOrderId: { type: Schema.Types.ObjectId, ref: "NetworkOrder" },
  },
  { timestamps: true },
);

export type StoreEventRecord = InferSchemaType<typeof StoreEventSchema> & { _id: mongoose.Types.ObjectId };
export const StoreEvent = (models.StoreEvent || model("StoreEvent", StoreEventSchema)) as Model<StoreEventRecord>;
