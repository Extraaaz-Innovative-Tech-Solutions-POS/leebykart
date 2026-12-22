import "server-only";

import type { StoreConnectionRecord } from "@/models/network/store.model";

export interface ExternalRef {
  externalProductId?: string | null;
  externalVariantId?: string | null;
  inventoryItemId?: string | null;
}

export interface PushProductInput {
  listingId: string;
  title: string;
  description: string;
  sku?: string;
  /** GST inclusive. */
  pricePaise: number;
  stock: number;
  images: string[];
  weightGrams: number;
  ref?: ExternalRef | null;
}

export interface TrackingInput {
  carrier: string;
  awb: string;
  url?: string;
}

/**
 * One interface, two stores (FR-13, FR-14). The order engine never sees a
 * store's own shapes: inbound orders arrive as a NormalisedOrder, and these
 * calls are the only way out.
 */
export interface StoreAdapter {
  /** Check the credentials; returns the store's name. */
  test(connection: StoreConnectionRecord): Promise<{ name?: string; primaryLocationId?: string }>;
  /** Subscribe the store's order webhooks to this app. Returns the hook ids. */
  registerWebhooks(connection: StoreConnectionRecord, appUrl: string): Promise<string[]>;
  pushProduct(connection: StoreConnectionRecord, input: PushProductInput): Promise<Required<Pick<ExternalRef, "externalProductId">> & ExternalRef>;
  setStock(connection: StoreConnectionRecord, ref: ExternalRef, stock: number): Promise<void>;
  setPrice(connection: StoreConnectionRecord, ref: ExternalRef, pricePaise: number): Promise<void>;
  pushTracking(connection: StoreConnectionRecord, externalOrderId: string, tracking: TrackingInput): Promise<void>;
}

export function appUrl() {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export const rupeesString = (paise: number) => (paise / 100).toFixed(2);
