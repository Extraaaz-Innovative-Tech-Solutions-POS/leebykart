import { NextRequest, NextResponse } from "next/server";
import { ValidationError } from "@/lib/api/errors";
import { isRetryableGatewayError } from "@/lib/payments/gateway-api-error";
import {
  isSslcommerzClosedStatus,
  sslcommerzTranIdKind,
  verifySslcommerzSignature,
} from "@/lib/payments/sslcommerz";
import { SSLCOMMERZ_TRAN_ID_PATTERN } from "@/lib/payments/sslcommerz-return";

/**
 * SSLCommerz's IPN: a server-to-server form POST for every payment that
 * reaches an end — paid, failed, cancelled, expired — whether or not the
 * payer's browser ever comes back.
 *
 * The body is not believed. `verify_sign` is a first filter (a body signed
 * with something other than the store password is dropped), and then the
 * payment is read from SSLCommerz's own API before anything is written: the
 * validation API by `val_id`, or the transaction query by `tran_id`.
 *
 * Answers 5xx only for what a retry could change — SSLCommerz or the database
 * not answering — and 200 for everything a retry would get the same answer
 * to. The models are imported inside the handler, never at module scope: they
 * reach the models barrel, and this route is loaded by tests that stub the
 * database.
 */

function ok() {
  return NextResponse.json({ received: true });
}

function retry() {
  return NextResponse.json({ error: "Failed to process IPN" }, { status: 500 });
}

async function readIpnFields(
  request: NextRequest,
): Promise<Record<string, string>> {
  const fields: Record<string, string> = {};
  try {
    const form = await request.formData();
    for (const [key, value] of form) {
      if (typeof value === "string") fields[key] = value;
    }
  } catch {
    // An unreadable body has no tran_id and is dropped below.
  }
  return fields;
}

export async function POST(request: NextRequest) {
  const fields = await readIpnFields(request);
  const tranId = String(fields.tran_id || "").trim();
  const valId = String(fields.val_id || "").trim() || undefined;
  if (!SSLCOMMERZ_TRAN_ID_PATTERN.test(tranId)) {
    console.error("SSLCommerz IPN without a usable tran_id");
    return ok();
  }

  try {
    const { connectDB } = await import("@/lib/db");
    await connectDB();
    const { getSettings } = await import("@/models/settings.model");
    const settings = await getSettings();
    const { resolveSslcommerzCredentials } = await import(
      "@/lib/settings/credentials"
    );
    const { storePassword } = resolveSslcommerzCredentials(
      settings.payment?.sslcommerz,
    );
    if (!storePassword) {
      // Nothing can be read until the store's keys are back; a retry may land
      // after they are.
      console.error("SSLCommerz IPN arrived but SSLCommerz is not configured");
      return retry();
    }

    if (!verifySslcommerzSignature(fields, storePassword)) {
      console.error("SSLCommerz IPN with a bad verify_sign:", tranId);
      return ok();
    }

    const kind = sslcommerzTranIdKind(tranId);

    // Dispatched before the checkout lookup: these `tran_id`s are never on a
    // checkout attempt or a checkout's order.
    if (kind === "platform") {
      // A vendor's boost, plan period or commission. Its tran_id is stored
      // before the session opens, so one that is not found is not ours.
      const { findPlatformPaymentBySslcommerzTranId, verifyPlatformPayment } =
        await import("@/lib/payments/platform-payments");
      const payment = await findPlatformPaymentBySslcommerzTranId(tranId);
      if (!payment) {
        console.error("SSLCommerz IPN for an unknown platform tran_id:", tranId);
        return ok();
      }
      await verifyPlatformPayment(payment, settings);
      return ok();
    }
    if (kind === "rider_top_up") {
      // A rider's wallet top-up, written before its session opened.
      const { settleRiderTopUpFromGateway } = await import(
        "@/lib/payments/rider-top-up"
      );
      const result = await settleRiderTopUpFromGateway({
        gateway: "sslcommerz",
        reference: tranId,
        paymentId: valId,
        settings,
      });
      if (!result.handled) {
        console.error("SSLCommerz IPN for an unknown top-up tran_id:", tranId);
      }
      return ok();
    }
    if (kind === "preorder_balance") {
      const { settlePreorderBalanceFromSslcommerz } = await import(
        "@/lib/payments/preorder-balance-sslcommerz"
      );
      const result = await settlePreorderBalanceFromSslcommerz({
        tranId,
        valId,
        settings,
      });
      if (result.reason === "not_a_balance_order") {
        console.error("SSLCommerz IPN for an unknown balance tran_id:", tranId);
      }
      return ok();
    }
    if (kind === "pay_link") {
      const { settleOrderPayFromSslcommerz } = await import(
        "@/lib/payments/order-pay"
      );
      const result = await settleOrderPayFromSslcommerz({ tranId, valId, settings });
      if (result.notOurs) {
        console.error("SSLCommerz IPN for an unknown Pay now tran_id:", tranId);
      }
      return ok();
    }

    const { findSslcommerzCheckout, recordSslcommerzFailure } = await import(
      "@/lib/payments/sslcommerz-orders"
    );
    const record = await findSslcommerzCheckout(tranId);
    if (!record) {
      // One of ours not written yet (the session is opened before the order
      // is), or a tran_id another site on the same SSLCommerz store made.
      // Only the first can be found on a retry.
      console.error("SSLCommerz IPN for an unknown tran_id:", tranId);
      return kind === "checkout" ? retry() : ok();
    }

    const { checkSslcommerzPayment } = await import(
      "@/lib/payments/sslcommerz-verify"
    );
    const check = await checkSslcommerzPayment({ tranId, valId, settings });

    if (check.state === "paid") {
      await check.settle();
      return ok();
    }

    if (check.state === "failed" && isSslcommerzClosedStatus(check.status)) {
      await recordSslcommerzFailure({
        record,
        tranId,
        status: check.status,
        transaction: check.transaction,
        source: "webhook",
      });
    }
    return ok();
  } catch (error) {
    // An answer that will not change on a retry: a cancelled order (its
    // payment refunded by the finalizer), a tran_id, amount or currency that
    // does not match.
    if (error instanceof ValidationError) {
      console.error(`SSLCommerz IPN for ${tranId} not applied:`, error.message);
      return ok();
    }
    console.error("Failed to process SSLCommerz IPN:", error);
    return isRetryableGatewayError(error) ? retry() : ok();
  }
}
