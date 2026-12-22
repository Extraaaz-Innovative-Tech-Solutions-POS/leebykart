import { createHmac, timingSafeEqual } from "node:crypto";

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** WooCommerce signs the raw body: base64 HMAC-SHA256 in `X-WC-Webhook-Signature`. */
export function wooSignature(rawBody: string, secret: string) {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
}

export function verifyWooSignature(rawBody: string, presented: string | null, secret: string) {
  return Boolean(presented) && safeEqual(wooSignature(rawBody, secret), presented!.trim());
}

/** Shopify webhooks: base64 HMAC-SHA256 of the raw body in `X-Shopify-Hmac-Sha256`. */
export function shopifyWebhookHmac(rawBody: string, secret: string) {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
}

export function verifyShopifyWebhook(rawBody: string, presented: string | null, secret: string) {
  return Boolean(presented) && safeEqual(shopifyWebhookHmac(rawBody, secret), presented!.trim());
}

/** Shopify OAuth redirects: hex HMAC over the sorted query without `hmac`. */
export function shopifyQueryHmac(params: URLSearchParams, secret: string) {
  const message = [...params.entries()]
    .filter(([k]) => k !== "hmac" && k !== "signature")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  return createHmac("sha256", secret).update(message).digest("hex");
}

export function verifyShopifyQuery(params: URLSearchParams, secret: string) {
  const presented = params.get("hmac");
  return Boolean(presented) && safeEqual(shopifyQueryHmac(params, secret), presented!);
}

/** Only `{name}.myshopify.com`: the shop host comes from the query and must not be steerable. */
export function isShopDomain(value: string | null | undefined): value is string {
  return Boolean(value && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(value));
}

/** A Woo site URL, reduced to its origin. */
export function normaliseSiteUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (!["https:", "http:"].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    return `${url.protocol}//${url.host}`.toLowerCase();
  } catch {
    return null;
  }
}
