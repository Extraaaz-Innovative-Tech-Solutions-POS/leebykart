import "server-only";

import { decryptSecret, type EncryptedSecret } from "@/lib/auth/secret-box";
import type { StoreConnectionRecord } from "@/models/network/store.model";
import { rupeesString, type StoreAdapter } from "@/lib/extraaaz/stores/adapter";
import { storeRequest } from "@/lib/extraaaz/stores/http";

const WEBHOOK_TOPICS = ["order.created", "order.updated"] as const;

function auth(connection: StoreConnectionRecord) {
  const key = decryptSecret(connection.credentials?.key as EncryptedSecret, "NETWORK_ENCRYPTION_KEY");
  const secret = decryptSecret(connection.credentials?.secret as EncryptedSecret, "NETWORK_ENCRYPTION_KEY");
  return `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}`;
}

function api<T>(connection: StoreConnectionRecord, method: string, path: string, body?: unknown) {
  return storeRequest<T>(method, `${connection.shopDomain}/wp-json/wc/v3${path}`, {
    headers: { authorization: auth(connection) },
    body,
  }).then((r) => r.body);
}

/** WooCommerce over its REST API with the seller's consumer key (read/write). */
export const wooAdapter: StoreAdapter = {
  async test(connection) {
    const status = await api<{ environment?: { site_url?: string }; settings?: { currency?: string } }>(connection, "GET", "/system_status");
    return { name: status?.environment?.site_url ?? connection.shopDomain };
  },

  async registerWebhooks(connection, appUrl) {
    const secret = decryptSecret(connection.webhookSecret as EncryptedSecret, "NETWORK_ENCRYPTION_KEY");
    const deliveryUrl = `${appUrl}/api/extraaaz/webhooks/woocommerce/${connection._id}`;
    const existing = await api<Array<{ id: number; topic: string; delivery_url: string }>>(connection, "GET", "/webhooks?per_page=100");
    const ids: string[] = [];
    for (const topic of WEBHOOK_TOPICS) {
      const found = existing.find((w) => w.topic === topic && w.delivery_url === deliveryUrl);
      if (found) {
        await api(connection, "PUT", `/webhooks/${found.id}`, { secret, status: "active" });
        ids.push(String(found.id));
        continue;
      }
      const created = await api<{ id: number }>(connection, "POST", "/webhooks", {
        name: `Lee by Kart ${topic}`,
        topic,
        delivery_url: deliveryUrl,
        secret,
        status: "active",
      });
      ids.push(String(created.id));
    }
    return ids;
  },

  async pushProduct(connection, input) {
    const body = {
      name: input.title,
      type: "simple",
      status: "publish",
      description: input.description,
      sku: input.sku ? `${input.sku}-X${input.listingId.slice(-4)}` : undefined,
      regular_price: rupeesString(input.pricePaise),
      manage_stock: true,
      stock_quantity: input.stock,
      weight: String(input.weightGrams / 1000),
      images: input.images.slice(0, 8).map((src) => ({ src })),
      meta_data: [{ key: "_extraaaz_listing", value: input.listingId }],
    };
    if (input.ref?.externalProductId) {
      const { images: _images, ...update } = body;
      void _images;
      await api(connection, "PUT", `/products/${input.ref.externalProductId}`, update);
      return { externalProductId: input.ref.externalProductId };
    }
    const created = await api<{ id: number }>(connection, "POST", "/products", body);
    return { externalProductId: String(created.id) };
  },

  async setStock(connection, ref, stock) {
    if (!ref.externalProductId) return;
    const path = ref.externalVariantId
      ? `/products/${ref.externalProductId}/variations/${ref.externalVariantId}`
      : `/products/${ref.externalProductId}`;
    await api(connection, "PUT", path, { manage_stock: true, stock_quantity: Math.max(0, stock) });
  },

  async setPrice(connection, ref, pricePaise) {
    if (!ref.externalProductId) return;
    const path = ref.externalVariantId
      ? `/products/${ref.externalProductId}/variations/${ref.externalVariantId}`
      : `/products/${ref.externalProductId}`;
    await api(connection, "PUT", path, { regular_price: rupeesString(pricePaise) });
  },

  async pushTracking(connection, externalOrderId, tracking) {
    // The extraaaz-woo plugin shows these on the order and in the customer's email.
    await api(connection, "PUT", `/orders/${externalOrderId}`, {
      meta_data: [
        { key: "_extraaaz_carrier", value: tracking.carrier },
        { key: "_extraaaz_awb", value: tracking.awb },
        { key: "_extraaaz_tracking_url", value: tracking.url ?? "" },
      ],
    });
    await api(connection, "POST", `/orders/${externalOrderId}/notes`, {
      note: `Shipped with ${tracking.carrier}, AWB ${tracking.awb}${tracking.url ? ` — track: ${tracking.url}` : ""}`,
      customer_note: true,
    });
  },
};
