import { NextRequest, NextResponse } from "next/server";
import { ValidationError } from "@/lib/api/errors";
import { isRetryableGatewayError } from "@/lib/payments/gateway-api-error";
import {
  confirmSnsSubscription,
  readSnsMessage,
  verifySnsMessage,
  type SnsMessage,
} from "@/lib/payments/sns";

/**
 * bKash's webhook: Amazon SNS messages, switched on by bKash support for the
 * URL the store gives them. A notification arrives only for a completed
 * payment, and names it by `trxID` and our invoice number.
 *
 * In order, and nothing out of it:
 *  1. The SNS signature is checked (certificate from SNS's own host only).
 *  2. The topic is checked against the store's: the one the admin entered,
 *     else the one pinned from the first verified message.
 *  3. Only then is a `SubscribeURL` opened — and only an SNS URL. The
 *     neighbour app opened any URL a request named, unchecked.
 *  4. A notification is de-duplicated by `MessageId` and settled from
 *     bKash's own Search — never from the message body.
 *
 * The models are imported inside the handler, never at module scope: they
 * reach the models barrel, and this route is loaded by tests that stub the
 * database.
 */

function ok(extra: Record<string, unknown> = {}) {
  return NextResponse.json({ received: true, ...extra });
}

function retry() {
  return NextResponse.json({ error: "Failed to process webhook" }, { status: 500 });
}

/**
 * The store's topic: the admin's, or pinned now from this verified message
 * when there is none. False when this message's topic is not it.
 */
async function topicIsOurs(message: SnsMessage): Promise<boolean> {
  const { Settings } = await import("@/models/settings.model");
  const read = async () =>
    String(
      (
        await Settings.findOne({})
          .select("payment.bkash.webhookTopicArn")
          .lean<{ payment?: { bkash?: { webhookTopicArn?: string } } } | null>()
      )?.payment?.bkash?.webhookTopicArn || "",
    ).trim();

  const pinned = await read();
  if (pinned) return pinned === message.TopicArn;

  // Pinned atomically, so two first messages cannot pin two topics.
  await Settings.updateOne(
    {
      $or: [
        { "payment.bkash.webhookTopicArn": { $exists: false } },
        { "payment.bkash.webhookTopicArn": null },
        { "payment.bkash.webhookTopicArn": "" },
      ],
    },
    { $set: { "payment.bkash.webhookTopicArn": message.TopicArn } },
  );
  console.info("bKash webhook topic pinned:", message.TopicArn);
  return (await read()) === message.TopicArn;
}

export async function POST(request: NextRequest) {
  // SNS posts JSON as text/plain.
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }
  const message = readSnsMessage(body);
  if (!message) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  let verified: boolean;
  try {
    verified = await verifySnsMessage(message);
  } catch (error) {
    // The certificate could not be fetched: SNS's outage, worth a retry.
    console.error("bKash webhook: SNS certificate unavailable:", error);
    return retry();
  }
  if (!verified) {
    console.error("bKash webhook with an invalid SNS signature:", message.MessageId);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    const { connectDB } = await import("@/lib/db");
    await connectDB();

    if (!(await topicIsOurs(message))) {
      console.error("bKash webhook from another SNS topic:", message.TopicArn);
      return ok();
    }

    if (message.Type === "SubscriptionConfirmation") {
      await confirmSnsSubscription(message);
      console.info("bKash webhook subscription confirmed:", message.TopicArn);
      return ok();
    }
    if (message.Type !== "Notification") {
      // An UnsubscribeConfirmation: bKash support turned it off. Nothing to do.
      return ok();
    }

    let notification: Record<string, unknown>;
    try {
      notification = JSON.parse(message.Message) as Record<string, unknown>;
    } catch {
      console.error("bKash webhook notification is not JSON:", message.MessageId);
      return ok();
    }

    const {
      acquireWebhookLease,
      completeWebhookLease,
      failWebhookLease,
    } = await import("@/lib/payments/webhook-event-lease");
    const trxID = typeof notification.trxID === "string" ? notification.trxID : null;
    const acquired = await acquireWebhookLease({
      provider: "bkash",
      eventId: message.MessageId,
      type: message.Type,
      eventCreatedAt: new Date(message.Timestamp),
      objectId: trxID,
    });
    if (!acquired) return ok({ duplicate: true });

    try {
      const { getSettings } = await import("@/models/settings.model");
      const settings = await getSettings();
      const { settleBkashNotification } = await import(
        "@/lib/payments/bkash-orders"
      );
      const outcome = await settleBkashNotification(
        {
          trxID: trxID || undefined,
          merchantInvoiceNumber:
            typeof notification.merchantInvoiceNumber === "string"
              ? notification.merchantInvoiceNumber
              : undefined,
          transactionStatus:
            typeof notification.transactionStatus === "string"
              ? notification.transactionStatus
              : undefined,
        },
        settings,
      );
      if (outcome !== "settled") {
        console.error(`bKash webhook ${message.MessageId} not applied: ${outcome}`);
      }
      await completeWebhookLease("bkash", message.MessageId);
      return ok();
    } catch (error) {
      await failWebhookLease("bkash", message.MessageId, error).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    // An answer that will not change on a retry: a cancelled order, an
    // amount or currency that does not match.
    if (error instanceof ValidationError) {
      console.error("bKash webhook not applied:", error.message);
      return ok();
    }
    console.error("Failed to process bKash webhook:", error);
    return isRetryableGatewayError(error) ? retry() : ok();
  }
}
