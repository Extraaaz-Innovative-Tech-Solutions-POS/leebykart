import "server-only";

import { Types } from "mongoose";
import { StoreConnection, StoreEvent, type StoreConnectionRecord, type StoreEventRecord } from "@/models/network/store.model";
import { NetworkListing } from "@/models/network/catalogue.model";
import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { listingForExternal, takeNetworkOrder, type IntakeLine } from "@/lib/extraaaz/orders";
import { forgetConnection, recordHealth } from "@/lib/extraaaz/stores/connections";
import { normaliseShopifyOrder, normaliseWooOrder, type NormalisedOrder } from "@/lib/extraaaz/stores/normalise";

const MAX_ATTEMPTS = 8;

/**
 * Keep an inbound webhook once. A second delivery with the same key is a
 * duplicate and does nothing (FR-15). Returns the event, or null for a repeat.
 */
export async function recordStoreEvent(input: {
  key: string;
  connectionId?: Types.ObjectId | string | null;
  platform: "woocommerce" | "shopify";
  shopDomain?: string;
  topic: string;
  payload: unknown;
}): Promise<StoreEventRecord | null> {
  try {
    const doc = await StoreEvent.create({
      ...input,
      connectionId: input.connectionId ? new Types.ObjectId(String(input.connectionId)) : undefined,
    });
    return doc.toObject() as StoreEventRecord;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return null;
    throw error;
  }
}

/** Work one event. Safe to call twice: it claims the event first. */
export async function processStoreEvent(id: string | Types.ObjectId) {
  const event = await StoreEvent.findOneAndUpdate(
    { _id: id, status: { $in: ["received", "failed"] }, attempts: { $lt: MAX_ATTEMPTS } },
    { $set: { status: "processing" }, $inc: { attempts: 1 } },
    { new: true },
  ).lean<StoreEventRecord>();
  if (!event) return;
  try {
    const outcome = await handle(event);
    await StoreEvent.updateOne(
      { _id: event._id },
      { $set: { status: outcome.ignored ? "ignored" : "processed", processedAt: new Date(), error: outcome.note ?? null, networkOrderId: outcome.networkOrderId } },
    );
  } catch (error) {
    const backoff = Math.min(6 * 3600_000, 60_000 * 2 ** (event.attempts ?? 1));
    await StoreEvent.updateOne(
      { _id: event._id },
      {
        $set: {
          status: "failed",
          error: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
          nextAttemptAt: new Date(Date.now() + backoff),
        },
      },
    );
  }
}

/** The retry sweep the network cron runs. */
export async function processPendingStoreEvents(limit = 50) {
  const due = await StoreEvent.find({
    status: { $in: ["received", "failed"] },
    attempts: { $lt: MAX_ATTEMPTS },
    nextAttemptAt: { $lte: new Date() },
  })
    .sort({ nextAttemptAt: 1 })
    .limit(limit)
    .select("_id")
    .lean<Array<{ _id: Types.ObjectId }>>();
  for (const e of due) await processStoreEvent(e._id);
  return due.length;
}

interface Outcome {
  ignored?: boolean;
  note?: string;
  networkOrderId?: Types.ObjectId;
}

async function handle(event: StoreEventRecord): Promise<Outcome> {
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const topic = event.topic.toLowerCase();

  // Shop-level topics first: they may arrive for a shop with no live connection.
  if (event.platform === "shopify") {
    if (topic === "app/uninstalled" || topic === "shop/redact") {
      const connections = await StoreConnection.find({ platform: "shopify", shopDomain: event.shopDomain }).select("_id").lean<Array<{ _id: Types.ObjectId }>>();
      for (const c of connections) {
        await forgetConnection(c._id);
        if (topic === "shop/redact") await redactCustomers({ connectionId: c._id });
      }
      return { note: `${connections.length} connection(s) removed` };
    }
    if (topic === "customers/redact") {
      const ids = ((payload.orders_to_redact as unknown[]) ?? []).map(String);
      const connections = await StoreConnection.find({ platform: "shopify", shopDomain: event.shopDomain }).select("_id").lean<Array<{ _id: Types.ObjectId }>>();
      for (const c of connections) await redactCustomers({ connectionId: c._id, externalIds: ids });
      return { note: `Redacted ${ids.length} order(s)` };
    }
    if (topic === "customers/data_request") {
      // The platform answers the merchant within Shopify's 30 days; nothing is sent to the shop automatically.
      const to = process.env.EXTRAAAZ_SUPPORT_EMAIL;
      const orderIds = ((payload.orders_requested as unknown[]) ?? []).map(String);
      if (to) {
        const { sendNetworkEmail } = await import("@/lib/extraaaz/notify");
        await sendNetworkEmail({
          organisationId: null,
          to,
          subject: `Shopify customer data request from ${event.shopDomain}`,
          heading: "Customer data request",
          body: `${event.shopDomain} asked for the data held on a customer (Shopify customer ${String((payload.customer as { id?: unknown } | undefined)?.id ?? "unknown")}). Orders: ${orderIds.join(", ") || "none listed"}. Reply to the merchant within 30 days with the network order details for these orders.`,
          dedupeKey: `shopify-data-request:${event._id}`,
        }).catch(() => undefined);
      }
      return { note: `Data request for ${orderIds.length} order(s) sent to the platform owner` };
    }
  }

  const connection = event.connectionId
    ? await StoreConnection.findById(event.connectionId).lean<StoreConnectionRecord>()
    : null;
  if (!connection || connection.status === "disconnected") return { ignored: true, note: "No live connection" };

  if (topic === "products/delete") {
    await NetworkListing.updateMany(
      { "externalRefs.connectionId": connection._id, "externalRefs.externalProductId": String(payload.id) },
      { $pull: { externalRefs: { connectionId: connection._id, externalProductId: String(payload.id) } } },
    );
    return { note: "Product link removed" };
  }

  const isOrderTopic = ["order.created", "order.updated", "orders/create", "orders/paid", "orders/cancelled"].includes(topic);
  if (!isOrderTopic) return { ignored: true, note: `Topic ${topic} not handled` };

  const normalised = event.platform === "shopify" ? normaliseShopifyOrder(payload as never) : normaliseWooOrder(payload as never);
  const existing = await NetworkOrder.findOne({ connectionId: connection._id, externalId: normalised.externalId }).lean<NetworkOrderRecord>();
  if (normalised.cancelled) {
    if (!existing) return { ignored: true, note: "Cancelled before it reached the network" };
    const { cancelNetworkOrder } = await import("@/lib/extraaaz/logistics");
    await cancelNetworkOrder(existing, `Cancelled on ${connection.platform}`);
    return { networkOrderId: existing._id, note: "Cancelled" };
  }
  if (existing) return { networkOrderId: existing._id, note: "Already taken" };
  if (!readyToTake(event.platform, payload, normalised)) return { ignored: true, note: "Not paid yet" };

  const lines: IntakeLine[] = [];
  for (const l of normalised.lines) {
    const listing = await listingForExternal(String(connection._id), l.externalProductId);
    if (!listing) continue;
    lines.push({
      productId: String(listing.productId),
      listingId: String(listing._id),
      sku: l.sku,
      title: l.title,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
    });
  }
  if (lines.length === 0) return { ignored: true, note: "No network products in this order" };
  const networkOnly = lines.length === normalised.lines.length;
  const { order } = await takeNetworkOrder({
    source: connection.platform as "woocommerce" | "shopify",
    sellerVendorId: connection.sellerVendorId,
    connectionId: String(connection._id),
    externalId: normalised.externalId,
    externalNumber: normalised.externalNumber,
    customer: normalised.customer,
    payment: normalised.payment,
    shippingPaise: networkOnly ? normalised.shippingPaise : 0,
    lines,
  });
  await recordHealth(connection._id, true);
  return { networkOrderId: order._id };
}

/** Prepaid orders wait for the money; COD orders are taken at once. */
function readyToTake(platform: string, payload: Record<string, unknown>, order: NormalisedOrder) {
  if (order.payment === "cod") return true;
  if (platform === "shopify") return ["paid", "partially_paid", "authorized"].includes(String(payload.financial_status));
  return ["processing", "on-hold", "completed"].includes(String(payload.status));
}

/** Remove a shopper's personal data from network orders, keeping the money and the pincode the books need. */
async function redactCustomers(filter: { connectionId: Types.ObjectId; externalIds?: string[] }) {
  await NetworkOrder.updateMany(
    { connectionId: filter.connectionId, ...(filter.externalIds ? { externalId: { $in: filter.externalIds } } : {}) },
    {
      $set: {
        "customer.name": "Redacted",
        "customer.email": null,
        "customer.phone": null,
        "customer.address.line1": null,
        "customer.address.line2": null,
      },
    },
  );
}
