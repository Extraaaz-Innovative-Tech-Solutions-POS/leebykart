import { NextRequest, NextResponse } from "next/server";
import { ValidationError } from "@/lib/api/errors";
import { isRetryableGatewayError } from "@/lib/payments/gateway-api-error";
import type { SettingsDocument } from "@/lib/payments/finalize-order";
import {
  paymateTranIdKind,
  readPaymateWebhookEvent,
  verifyPaymateSignature,
} from "@/lib/payments/paymate";
import { PAYMATE_TRAN_ID_PATTERN } from "@/lib/payments/paymate-return";

/**
 * PayMate's webhook, added under Developers → Webhooks: a JSON POST whenever
 * a payment (or a payout) changes, signed with `Paymate-Signature`.
 *
 * In order, and nothing out of it:
 *  1. The raw body's signature is checked against the endpoint secret. A bad
 *     one is answered 400, so PayMate retries it and its Delivery logs show
 *     it — once the admin fixes the secret, the retry gets through.
 *  2. The payment the event names is read back from PayMate by `id`; the
 *     event's own body settles nothing.
 *  3. The same event can arrive more than once. A lease on `<event>:<payment
 *     id>` keeps two copies from racing, and the settlement is idempotent on
 *     the payment anyway.
 *
 * Answers 5xx only for what a retry could change. The models are imported
 * inside the handler, never at module scope: they reach the models barrel,
 * and this route is loaded by tests that stub the database.
 */

const PAYMENT_EVENTS: ReadonlySet<string> = new Set([
  "payment.succeeded",
  "payment.failed",
  "payment.cancelled",
  "payment.pending",
]);

function ok(extra: Record<string, unknown> = {}) {
  return NextResponse.json({ received: true, ...extra });
}

function retry() {
  return NextResponse.json({ error: "Failed to process webhook" }, { status: 500 });
}

/** Thrown when a retry could find what this delivery could not. */
class RetryLater extends Error {}

async function settleCheckoutPayment(params: {
  tranId: string;
  paymentId: string;
  settings: SettingsDocument;
}): Promise<void> {
  const { tranId, paymentId, settings } = params;
  const { findPaymateCheckout, notePaymatePayment, recordPaymateFailure } =
    await import("@/lib/payments/paymate-orders");
  const record = await findPaymateCheckout(tranId);
  if (!record) {
    // The session is opened before the order is written, so the order may
    // not exist yet; a reference another site on the same PayMate account
    // made never will. Only the first is found on a retry.
    throw new RetryLater(`PayMate webhook for an unknown reference: ${tranId}`);
  }
  await notePaymatePayment(record, paymentId);

  const { checkPaymatePayment } = await import("@/lib/payments/paymate-verify");
  const check = await checkPaymatePayment({ tranId, paymentId, settings });
  if (check.state === "paid") {
    await check.settle();
    return;
  }
  if (check.state === "failed") {
    await recordPaymateFailure({
      record,
      tranId,
      paymentId,
      payment: check.payment,
      status: check.status,
      source: "webhook",
    });
  }
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();

  try {
    const { connectDB } = await import("@/lib/db");
    await connectDB();
    const { getSettings } = await import("@/models/settings.model");
    const settings = await getSettings();
    const { resolvePaymateCredentials } = await import("@/lib/settings/credentials");
    const { webhookSecret } = resolvePaymateCredentials(settings.payment?.paymate);
    if (!webhookSecret) {
      // Nothing can be checked until the secret is saved; a retry may land
      // after it is.
      console.error("PayMate webhook arrived but no webhook secret is configured");
      return retry();
    }

    if (
      !verifyPaymateSignature({
        rawBody,
        header: request.headers.get("paymate-signature"),
        secret: webhookSecret,
      })
    ) {
      console.error("PayMate webhook with a bad or stale signature");
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }

    let event: ReturnType<typeof readPaymateWebhookEvent> = null;
    try {
      event = readPaymateWebhookEvent(JSON.parse(rawBody));
    } catch {
      // Not JSON; dropped below.
    }
    if (!event) {
      console.error("PayMate webhook that is not an event");
      return ok();
    }

    if (event.event === "refund.succeeded") {
      const { syncPaymateRefundsNow } = await import("@/lib/payments/gateway-refund-sync");
      await syncPaymateRefundsNow(settings);
      return ok();
    }
    // Payouts and anything newer: nothing this store acts on.
    if (!PAYMENT_EVENTS.has(event.event)) return ok();

    const paymentId = String(event.payment?.id || "").trim();
    const tranId = String(event.reference || "").trim();
    if (!paymentId || !PAYMATE_TRAN_ID_PATTERN.test(tranId)) {
      console.error(`PayMate ${event.event} without a payment id or a usable reference`);
      return ok();
    }
    const kind = paymateTranIdKind(tranId);
    if (!kind) {
      console.error("PayMate webhook for a reference this store did not make:", tranId);
      return ok();
    }

    const {
      acquireWebhookLease,
      completeWebhookLease,
      failWebhookLease,
    } = await import("@/lib/payments/webhook-event-lease");
    const eventId = `${event.event}:${paymentId}`;
    const timestamp = Number(request.headers.get("paymate-timestamp"));
    const acquired = await acquireWebhookLease({
      provider: "paymate",
      eventId,
      type: event.event,
      eventCreatedAt: timestamp > 0 ? new Date(timestamp * 1000) : null,
      objectId: paymentId,
    });
    if (!acquired) return ok({ duplicate: true });

    try {
      if (kind === "checkout") {
        await settleCheckoutPayment({ tranId, paymentId, settings });
      } else if (kind === "rider_top_up") {
        // A rider's wallet top-up: written before its session opened, and
        // PayMate names the payment nowhere else.
        const { settleRiderTopUpFromGateway } = await import("@/lib/payments/rider-top-up");
        const result = await settleRiderTopUpFromGateway({ gateway: "paymate", reference: tranId, paymentId, settings });
        if (!result.handled) {
          console.error("PayMate webhook for an unknown top-up reference:", tranId);
        }
      } else if (kind === "pay_link") {
        // A Pay now session: its reference is stamped before the session
        // opens, so one that is not found is not ours.
        const { settleOrderPayFromPaymate } = await import("@/lib/payments/order-pay");
        const result = await settleOrderPayFromPaymate({ tranId, paymentId, settings });
        if (result.notOurs) {
          console.error("PayMate webhook for an unknown Pay now reference:", tranId);
        }
      } else {
        const { settlePreorderBalanceFromPaymate } = await import(
          "@/lib/payments/preorder-balance-paymate"
        );
        const result = await settlePreorderBalanceFromPaymate({ tranId, paymentId, settings });
        if (result.reason === "not_a_balance_order") {
          console.error("PayMate webhook for an unknown balance reference:", tranId);
        }
      }
      await completeWebhookLease("paymate", eventId);
      return ok();
    } catch (error) {
      await failWebhookLease("paymate", eventId, error).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    if (error instanceof RetryLater) {
      console.error(error.message);
      return retry();
    }
    // An answer that will not change on a retry: a cancelled order (its
    // payment refunded by the finalizer), an amount or currency that does not
    // match, a Sandbox payment in live mode.
    if (error instanceof ValidationError) {
      console.error("PayMate webhook not applied:", error.message);
      return ok();
    }
    console.error("Failed to process PayMate webhook:", error);
    return isRetryableGatewayError(error) ? retry() : ok();
  }
}
