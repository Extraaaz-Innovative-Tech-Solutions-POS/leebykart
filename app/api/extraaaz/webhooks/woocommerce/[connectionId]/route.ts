import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";
import { connectDB } from "@/lib/db";
import { afterResponse } from "@/lib/after-response";
import { decryptSecret, type EncryptedSecret } from "@/lib/auth/secret-box";
import { StoreConnection, type StoreConnectionRecord } from "@/models/network/store.model";
import { processStoreEvent, recordStoreEvent } from "@/lib/extraaaz/stores/events";
import { verifyWooSignature } from "@/lib/extraaaz/stores/signatures";

export const runtime = "nodejs";

/**
 * WooCommerce order webhooks for one connection, signed with that
 * connection's secret. Stored once by key, answered at once, worked after.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ connectionId: string }> }) {
  const { connectionId } = await params;
  if (!Types.ObjectId.isValid(connectionId)) return NextResponse.json({ received: false }, { status: 404 });
  const rawBody = await request.text();
  await connectDB();
  const connection = await StoreConnection.findById(connectionId)
    .select("webhookSecret status platform shopDomain")
    .lean<StoreConnectionRecord>();
  if (!connection || connection.platform !== "woocommerce" || !connection.webhookSecret) {
    return NextResponse.json({ received: false }, { status: 404 });
  }
  const secret = decryptSecret(connection.webhookSecret as EncryptedSecret, "NETWORK_ENCRYPTION_KEY");
  const topic = request.headers.get("x-wc-webhook-topic") ?? "";
  // Woo pings a new hook with an unsigned form body; accept it so the hook stays active.
  if (!topic && rawBody.startsWith("webhook_id=")) return NextResponse.json({ received: true, ping: true });
  if (!verifyWooSignature(rawBody, request.headers.get("x-wc-webhook-signature"), secret)) {
    return NextResponse.json({ received: false }, { status: 401 });
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ received: false }, { status: 400 });
  }
  const key = `woo:${connectionId}:${topic}:${payload.id}:${payload.status ?? ""}:${payload.date_modified_gmt ?? payload.date_modified ?? ""}`;
  const event = await recordStoreEvent({
    key,
    connectionId,
    platform: "woocommerce",
    shopDomain: connection.shopDomain,
    topic,
    payload,
  });
  if (!event) return NextResponse.json({ received: true, duplicate: true });
  afterResponse(() => processStoreEvent(event._id));
  return NextResponse.json({ received: true });
}
