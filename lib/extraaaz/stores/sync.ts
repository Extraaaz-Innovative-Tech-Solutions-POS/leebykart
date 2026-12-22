import "server-only";

import { Types } from "mongoose";
import { Product } from "@/models/product.model";
import { NetworkCatalogueItem, NetworkListing, type CatalogueItemRecord, type ListingRecord } from "@/models/network/catalogue.model";
import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { StoreConnection, type StoreConnectionRecord } from "@/models/network/store.model";
import { adapterFor, withHealth } from "@/lib/extraaaz/stores/connections";

type ProductLean = {
  name: string;
  description?: string;
  sku?: string;
  images?: string[];
  stock?: number;
  variants?: Array<{ stock?: number }>;
};

const stockOf = (p: ProductLean) => (p.variants?.length ? p.variants.reduce((s, v) => s + (v.stock ?? 0), 0) : p.stock ?? 0);

/**
 * Push a listing to every active store of its seller (FR-16): created on the
 * first push, updated after. A paused listing goes to zero stock rather than
 * being deleted, so the store keeps its URL and reviews.
 */
export async function pushListing(listingId: string, onlyConnectionId?: string) {
  const listing = await NetworkListing.findById(listingId).lean<ListingRecord>();
  if (!listing) return [];
  const connections = await StoreConnection.find({
    sellerVendorId: listing.sellerVendorId,
    status: { $in: ["active", "error"] },
    ...(onlyConnectionId ? { _id: new Types.ObjectId(onlyConnectionId) } : {}),
  }).lean<StoreConnectionRecord[]>();
  if (connections.length === 0) return [];
  const [product, item] = await Promise.all([
    Product.findById(listing.productId).select("name description sku images stock variants.stock").lean<ProductLean>(),
    NetworkCatalogueItem.findById(listing.catalogueItemId).lean<CatalogueItemRecord>(),
  ]);
  if (!product || !item) return [];
  const results: Array<{ connectionId: string; ok: boolean; error?: string }> = [];
  for (const c of connections) {
    const ref = (listing.externalRefs ?? []).find((r) => String(r.connectionId) === String(c._id));
    // A draft listing is never created on a store; an existing one is zeroed when paused.
    if (listing.status !== "published" && !ref?.externalProductId) continue;
    try {
      const pushed = await withHealth(c, () =>
        adapterFor(c.platform).pushProduct(c, {
          listingId: String(listing._id),
          title: listing.title || product.name,
          description: listing.description || product.description || "",
          sku: product.sku,
          pricePaise: listing.pricePaise,
          stock: listing.status === "published" ? stockOf(product) : 0,
          images: product.images ?? [],
          weightGrams: item.weightGrams ?? 500,
          ref,
        }),
      );
      const entry = {
        connectionId: c._id,
        platform: c.platform,
        externalProductId: pushed.externalProductId,
        externalVariantId: pushed.externalVariantId ?? ref?.externalVariantId,
        inventoryItemId: pushed.inventoryItemId ?? ref?.inventoryItemId,
        pushedAt: new Date(),
        lastError: null,
      };
      await NetworkListing.updateOne({ _id: listing._id }, { $pull: { externalRefs: { connectionId: c._id } } });
      await NetworkListing.updateOne({ _id: listing._id }, { $push: { externalRefs: entry } });
      results.push({ connectionId: String(c._id), ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await NetworkListing.updateOne(
        { _id: listing._id, "externalRefs.connectionId": c._id },
        { $set: { "externalRefs.$.lastError": message.slice(0, 500) } },
      );
      results.push({ connectionId: String(c._id), ok: false, error: message });
    }
  }
  return results;
}

/** Supplier stock moved: every linked store follows (FR-17). */
export async function pushStock(listingId: string, stock: number) {
  const listing = await NetworkListing.findById(listingId).lean<ListingRecord>();
  if (!listing?.externalRefs?.length) return;
  const effective = listing.status === "published" ? stock : 0;
  for (const ref of listing.externalRefs) {
    const c = await StoreConnection.findOne({ _id: ref.connectionId, status: { $in: ["active", "error"] } }).lean<StoreConnectionRecord>();
    if (!c) continue;
    await withHealth(c, () => adapterFor(c.platform).setStock(c, ref, effective)).catch(() => undefined);
  }
}

/** A seller repriced a listing: the stores follow. */
export async function pushPrice(listingId: string) {
  const listing = await NetworkListing.findById(listingId).lean<ListingRecord>();
  if (!listing?.externalRefs?.length) return;
  for (const ref of listing.externalRefs) {
    const c = await StoreConnection.findOne({ _id: ref.connectionId, status: { $in: ["active", "error"] } }).lean<StoreConnectionRecord>();
    if (!c) continue;
    await withHealth(c, () => adapterFor(c.platform).setPrice(c, ref, listing.pricePaise)).catch(() => undefined);
  }
}

/** The order shipped: the AWB goes back to the store the order came from (FR-18). */
export async function pushTracking(networkOrderId: string) {
  const order = await NetworkOrder.findById(networkOrderId).lean<NetworkOrderRecord>();
  if (!order?.connectionId || !order.externalId) return;
  const shipment = (order.shipments ?? []).find((s) => s.awb);
  if (!shipment?.awb) return;
  const c = await StoreConnection.findOne({ _id: order.connectionId, status: { $in: ["active", "error"] } }).lean<StoreConnectionRecord>();
  if (!c) return;
  try {
    await withHealth(c, () =>
      adapterFor(c.platform).pushTracking(c, order.externalId!, {
        carrier: shipment.carrier ?? "Courier",
        awb: shipment.awb!,
        url: shipment.trackingUrl ?? undefined,
      }),
    );
    await NetworkOrder.updateOne({ _id: order._id }, { $set: { "writeBack.trackingPushedAt": new Date(), "writeBack.lastError": null } });
  } catch (error) {
    await NetworkOrder.updateOne(
      { _id: order._id },
      { $set: { "writeBack.lastError": (error instanceof Error ? error.message : String(error)).slice(0, 500) } },
    );
  }
}
