import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { resolveSteadfastCredentials } from "@/lib/settings/credentials";
import { carrierAdapter } from "@/lib/shipping/carriers/registry";
import { carrierWebhookTokenMatches } from "@/lib/shipping/carriers/webhook-secret";

export const runtime = "nodejs";

/**
 * Steadfast's answer shape. Their panel reads the body, not only the status, so
 * every reply — the refusals included — says in their words what happened.
 */
function reply(
  status: "success" | "error",
  message: string,
  httpStatus = 200,
) {
  return NextResponse.json({ status, message }, { status: httpStatus });
}

/** The token from `Authorization: Bearer …`, or null. */
function bearerToken(request: NextRequest): string | null {
  const header = request.headers.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1]!.trim() : null;
}

/**
 * Steadfast delivery and tracking callbacks.
 *
 * Authenticated by the bearer token the merchant types into both Settings →
 * Shipping and the Steadfast panel, compared in constant time. The body is used
 * for one thing only: finding which parcel changed. Its `status` is never
 * written — the worker asks Steadfast for the consignment's status itself, and
 * that answer goes through the same tracking cascade as every carrier's. So an
 * order moves, notifies and settles its cash on delivery exactly as it would
 * from a poll, and a replayed or out-of-order callback cannot walk a parcel
 * backwards: `shipmentStatusForTracking` refuses a regression, and the event
 * ledger drops a delivery it has already seen.
 *
 * A vendor shipping on its own Steadfast account has no token here to send,
 * so its parcels are kept current by the tracking sweep instead.
 *
 * Models are imported inside the handler, never at module scope, so the
 * webhook tests' `@/lib/db` mock is not bypassed by a model loading first.
 */
export async function POST(request: NextRequest) {
  await connectDB();
  const { getSettings } = await import("@/models/settings.model");
  const settings = await getSettings();
  const { webhookToken } = resolveSteadfastCredentials(
    settings.shipping?.carriers?.steadfast,
  );

  if (!carrierWebhookTokenMatches(bearerToken(request), webhookToken)) {
    return reply("error", "Invalid bearer token.", 401);
  }

  const rawBody = await request.text();
  const envelope = carrierAdapter("steadfast").parseWebhook({
    rawBody,
    headers: request.headers,
    url: new URL(request.url),
  });
  if (!envelope) {
    // Not an event about a consignment. Refusing it would only make Steadfast
    // retry something we can never use.
    return reply("success", "Webhook received; nothing to update.");
  }

  const { acquireWebhookLease, completeWebhookLease, failWebhookLease } =
    await import("@/lib/payments/webhook-event-lease");

  const acquired = await acquireWebhookLease({
    provider: "steadfast",
    eventId: envelope.eventId,
    type: envelope.type,
    objectId: envelope.objectId ?? envelope.reference ?? null,
  });
  if (!acquired) {
    return reply("success", "Webhook already received.");
  }

  try {
    const { Shipment } = await import("@/models/shipment.model");
    // By consignment id first — it is what Steadfast is surest of — then by the
    // invoice we booked under, for a booking whose create response was lost
    // and so never recorded the id.
    const shipment =
      (envelope.objectId
        ? await Shipment.findOne({
            provider: "steadfast",
            providerShipmentId: envelope.objectId,
          })
            .select("_id orderId subOrderId vendorId")
            .lean()
        : null) ??
      (envelope.reference
        ? await Shipment.findOne({
            provider: "steadfast",
            providerOrderId: envelope.reference,
          })
            .select("_id orderId subOrderId vendorId")
            .lean()
        : null);

    if (!shipment) {
      // A consignment booked in the Steadfast panel by hand, or on another
      // store's account sharing this URL. Acknowledged so Steadfast stops
      // retrying, and logged so a missing parcel can still be traced.
      console.warn("Steadfast webhook for an unknown consignment", {
        consignmentId: envelope.objectId,
        invoice: envelope.reference,
        type: envelope.type,
      });
      await completeWebhookLease("steadfast", envelope.eventId);
      return reply("success", "Webhook received; consignment not found.");
    }

    const { enqueueShipmentJob } = await import(
      "@/lib/shipping/carriers/shipment-worker"
    );
    await enqueueShipmentJob({
      orderId: shipment.orderId,
      subOrderId: shipment.subOrderId,
      vendorId: shipment.vendorId,
      shipmentId: shipment._id,
      kind: "sync_tracking",
      provider: "steadfast",
    });

    await completeWebhookLease("steadfast", envelope.eventId);
    return reply("success", "Webhook received successfully.");
  } catch (error) {
    await failWebhookLease("steadfast", envelope.eventId, error);
    // A 5xx is what makes Steadfast deliver it again once we are back.
    return reply("error", "Webhook could not be processed.", 500);
  }
}
