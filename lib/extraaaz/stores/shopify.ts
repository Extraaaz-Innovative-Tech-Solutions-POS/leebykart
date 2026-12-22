import "server-only";

import { decryptSecret, encryptSecret, type EncryptedSecret } from "@/lib/auth/secret-box";
import { ServiceUnavailableError } from "@/lib/api/errors";
import { StoreConnection, type StoreConnectionRecord } from "@/models/network/store.model";
import { rupeesString, type StoreAdapter } from "@/lib/extraaaz/stores/adapter";
import { storeRequest, StoreHttpError } from "@/lib/extraaaz/stores/http";

export const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || "2025-07";
export const SHOPIFY_SCOPES =
  process.env.SHOPIFY_SCOPES ||
  "read_products,write_products,read_orders,read_inventory,write_inventory,read_locations,read_merchant_managed_fulfillment_orders,write_merchant_managed_fulfillment_orders,read_fulfillments,write_fulfillments";

/** Webhooks this app subscribes per shop; the compliance topics live in shopify.app.toml. */
const WEBHOOK_TOPICS = ["ORDERS_CREATE", "ORDERS_PAID", "ORDERS_CANCELLED", "APP_UNINSTALLED", "PRODUCTS_DELETE"] as const;

export function shopifyAppCredentials() {
  const apiKey = process.env.SHOPIFY_API_KEY;
  const apiSecret = process.env.SHOPIFY_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new ServiceUnavailableError("The Shopify app is not configured (SHOPIFY_API_KEY, SHOPIFY_API_SECRET)", undefined, "SHOPIFY_NOT_CONFIGURED");
  }
  return { apiKey, apiSecret };
}

interface TokenResponse {
  access_token: string;
  scope?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}

/** Seal a token response onto the connection fields. */
export function tokenFields(token: TokenResponse) {
  const now = Date.now();
  return {
    "credentials.key": encryptSecret(token.access_token, "NETWORK_ENCRYPTION_KEY"),
    "credentials.refreshToken": token.refresh_token ? encryptSecret(token.refresh_token, "NETWORK_ENCRYPTION_KEY") : undefined,
    "credentials.expiresAt": token.expires_in ? new Date(now + token.expires_in * 1000) : undefined,
    "credentials.refreshExpiresAt": token.refresh_token_expires_in ? new Date(now + token.refresh_token_expires_in * 1000) : undefined,
    "credentials.scopes": token.scope,
  };
}

/** Exchange the OAuth code for an expiring offline token. */
export async function exchangeShopifyCode(shop: string, code: string): Promise<TokenResponse> {
  const { apiKey, apiSecret } = shopifyAppCredentials();
  const res = await storeRequest<TokenResponse>("POST", `https://${shop}/admin/oauth/access_token`, {
    body: { client_id: apiKey, client_secret: apiSecret, code, expiring: 1 },
  });
  return res.body;
}

async function accessToken(connection: StoreConnectionRecord): Promise<string> {
  const expiresAt = connection.credentials?.expiresAt ? new Date(connection.credentials.expiresAt).getTime() : null;
  if (expiresAt && expiresAt - Date.now() < 5 * 60_000 && connection.credentials?.refreshToken) {
    const { apiKey, apiSecret } = shopifyAppCredentials();
    const refresh = decryptSecret(connection.credentials.refreshToken as EncryptedSecret, "NETWORK_ENCRYPTION_KEY");
    const res = await storeRequest<TokenResponse>("POST", `https://${connection.shopDomain}/admin/oauth/access_token`, {
      body: { client_id: apiKey, client_secret: apiSecret, grant_type: "refresh_token", refresh_token: refresh },
    });
    const fields = Object.fromEntries(Object.entries(tokenFields(res.body)).filter(([, v]) => v !== undefined));
    await StoreConnection.updateOne({ _id: connection._id }, { $set: fields });
    return res.body.access_token;
  }
  return decryptSecret(connection.credentials?.key as EncryptedSecret, "NETWORK_ENCRYPTION_KEY");
}

async function graphql<T>(connection: StoreConnectionRecord, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const token = await accessToken(connection);
  const res = await storeRequest<{ data?: T; errors?: Array<{ message: string }> }>(
    "POST",
    `https://${connection.shopDomain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
    { headers: { "x-shopify-access-token": token }, body: { query, variables } },
  );
  if (res.body.errors?.length) throw new StoreHttpError(res.body.errors.map((e) => e.message).join("; "), 200);
  return res.body.data as T;
}

function userErrors(result: { userErrors?: Array<{ field?: string[]; message: string }> } | null | undefined) {
  if (result?.userErrors?.length) {
    throw new StoreHttpError(result.userErrors.map((e) => `${e.field?.join(".") ?? ""} ${e.message}`.trim()).join("; "), 422);
  }
}

const gid = (kind: string, id: string) => (id.startsWith("gid://") ? id : `gid://shopify/${kind}/${id}`);
const numeric = (id: string) => id.split("/").pop() ?? id;

export const shopifyAdapter: StoreAdapter = {
  async test(connection) {
    const data = await graphql<{ shop: { name: string }; locations: { nodes: Array<{ id: string }> } }>(
      connection,
      `{ shop { name } locations(first: 1, query: "active:true") { nodes { id } } }`,
    );
    return { name: data.shop.name, primaryLocationId: data.locations.nodes[0]?.id };
  },

  async registerWebhooks(connection, appUrl) {
    const callbackUrl = `${appUrl}/api/extraaaz/webhooks/shopify`;
    const ids: string[] = [];
    for (const topic of WEBHOOK_TOPICS) {
      const data = await graphql<{
        webhookSubscriptionCreate: { webhookSubscription: { id: string } | null; userErrors: Array<{ field?: string[]; message: string }> };
      }>(
        connection,
        `mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
          webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id } userErrors { field message } }
        }`,
        { topic, sub: { callbackUrl, format: "JSON" } },
      );
      const errors = data.webhookSubscriptionCreate.userErrors.filter((e) => !/already been taken/i.test(e.message));
      userErrors({ userErrors: errors });
      if (data.webhookSubscriptionCreate.webhookSubscription) ids.push(data.webhookSubscriptionCreate.webhookSubscription.id);
    }
    return ids;
  },

  async pushProduct(connection, input) {
    const locationId = connection.primaryLocationId;
    const variant: Record<string, unknown> = {
      optionValues: [{ optionName: "Title", name: "Default Title" }],
      price: rupeesString(input.pricePaise),
      sku: input.sku ? `${input.sku}-X${input.listingId.slice(-4)}` : undefined,
      inventoryItem: { tracked: true, measurement: { weight: { unit: "GRAMS", value: input.weightGrams } } },
      ...(locationId ? { inventoryQuantities: [{ locationId, name: "available", quantity: Math.max(0, input.stock) }] } : {}),
    };
    if (input.ref?.externalVariantId) variant.id = gid("ProductVariant", input.ref.externalVariantId);
    const productInput: Record<string, unknown> = {
      title: input.title,
      descriptionHtml: input.description,
      status: "ACTIVE",
      productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
      variants: [variant],
      metafields: [{ namespace: "extraaaz", key: "listing", type: "single_line_text_field", value: input.listingId }],
      ...(input.ref?.externalProductId
        ? { id: gid("Product", input.ref.externalProductId) }
        : { files: input.images.slice(0, 8).map((src) => ({ originalSource: src, contentType: "IMAGE" })) }),
    };
    const data = await graphql<{
      productSet: {
        product: { id: string; variants: { nodes: Array<{ id: string; inventoryItem: { id: string } }> } } | null;
        userErrors: Array<{ field?: string[]; message: string }>;
      };
    }>(
      connection,
      `mutation($input: ProductSetInput!) {
        productSet(synchronous: true, input: $input) {
          product { id variants(first: 1) { nodes { id inventoryItem { id } } } }
          userErrors { field message }
        }
      }`,
      { input: productInput },
    );
    userErrors(data.productSet);
    const product = data.productSet.product!;
    const first = product.variants.nodes[0];
    return {
      externalProductId: numeric(product.id),
      externalVariantId: first ? numeric(first.id) : undefined,
      inventoryItemId: first?.inventoryItem.id,
    };
  },

  async setStock(connection, ref, stock) {
    if (!ref.inventoryItemId || !connection.primaryLocationId) return;
    const data = await graphql<{ inventorySetQuantities: { userErrors: Array<{ field?: string[]; message: string }> } }>(
      connection,
      `mutation($input: InventorySetQuantitiesInput!) {
        inventorySetQuantities(input: $input) { userErrors { field message } }
      }`,
      {
        input: {
          name: "available",
          reason: "correction",
          ignoreCompareQuantity: true,
          quantities: [{ inventoryItemId: ref.inventoryItemId, locationId: connection.primaryLocationId, quantity: Math.max(0, stock) }],
        },
      },
    );
    userErrors(data.inventorySetQuantities);
  },

  async setPrice(connection, ref, pricePaise) {
    if (!ref.externalProductId || !ref.externalVariantId) return;
    const data = await graphql<{ productVariantsBulkUpdate: { userErrors: Array<{ field?: string[]; message: string }> } }>(
      connection,
      `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) { userErrors { field message } }
      }`,
      {
        productId: gid("Product", ref.externalProductId),
        variants: [{ id: gid("ProductVariant", ref.externalVariantId), price: rupeesString(pricePaise) }],
      },
    );
    userErrors(data.productVariantsBulkUpdate);
  },

  async pushTracking(connection, externalOrderId, tracking) {
    const data = await graphql<{ order: { fulfillmentOrders: { nodes: Array<{ id: string; status: string }> } } | null }>(
      connection,
      `query($id: ID!) { order(id: $id) { fulfillmentOrders(first: 10) { nodes { id status } } } }`,
      { id: gid("Order", externalOrderId) },
    );
    const open = (data.order?.fulfillmentOrders.nodes ?? []).filter((f) => ["OPEN", "IN_PROGRESS"].includes(f.status));
    if (open.length === 0) return;
    const result = await graphql<{ fulfillmentCreate: { userErrors: Array<{ field?: string[]; message: string }> } }>(
      connection,
      `mutation($fulfillment: FulfillmentInput!) {
        fulfillmentCreate(fulfillment: $fulfillment) { userErrors { field message } }
      }`,
      {
        fulfillment: {
          lineItemsByFulfillmentOrder: open.map((f) => ({ fulfillmentOrderId: f.id })),
          trackingInfo: { company: tracking.carrier, number: tracking.awb, ...(tracking.url ? { url: tracking.url } : {}) },
          notifyCustomer: true,
        },
      },
    );
    userErrors(result.fulfillmentCreate);
  },
};
