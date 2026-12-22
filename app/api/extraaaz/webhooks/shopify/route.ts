import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { afterResponse } from "@/lib/after-response";
import { StoreConnection, type StoreConnectionRecord } from "@/models/network/store.model";
import { processStoreEvent, recordStoreEvent } from "@/lib/extraaaz/stores/events";
import { isShopDomain, verifyShopifyWebhook } from "@/lib/extraaaz/stores/signatures";

export const runtime = "nodejs";

/**
 * Every Shopify webhook for the app, compliance topics included
 * (customers/data_request, customers/redact, shop/redact). The HMAC is the
 * app secret's; a bad one is a 401, as Shopify's review requires.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) return NextResponse.json({ received: false }, { status: 503 });
  if (!verifyShopifyWebhook(rawBody, request.headers.get("x-shopify-hmac-sha256"), secret)) {
    return NextResponse.json({ received: false }, { status: 401 });
  }
  const shop = request.headers.get("x-shopify-shop-domain")?.toLowerCase() ?? "";
  const topic = request.headers.get("x-shopify-topic") ?? "";
  const webhookId = request.headers.get("x-shopify-webhook-id") ?? request.headers.get("x-shopify-event-id");
  if (!isShopDomain(shop) || !topic || !webhookId) return NextResponse.json({ received: false }, { status: 400 });
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ received: false }, { status: 400 });
  }
  await connectDB();
  const connection = await StoreConnection.findOne({ platform: "shopify", shopDomain: shop, status: { $ne: "disconnected" } })
    .select("_id")
    .lean<StoreConnectionRecord>();
  const event = await recordStoreEvent({
    key: `shopify:${webhookId}`,
    connectionId: connection?._id ?? null,
    platform: "shopify",
    shopDomain: shop,
    topic,
    payload,
  });
  if (!event) return NextResponse.json({ received: true, duplicate: true });
  afterResponse(() => processStoreEvent(event._id));
  return NextResponse.json({ received: true });
}
