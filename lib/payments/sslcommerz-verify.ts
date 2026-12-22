import { ValidationError } from "@/lib/api/errors";
import type { SettingsDocument } from "@/lib/payments/finalize-order";
import {
  getSslcommerzCredentials,
  isSslcommerzClosedStatus,
  isSslcommerzPaidStatus,
  querySslcommerzTransaction,
  validateSslcommerzPayment,
  type SslcommerzCredentials,
  type SslcommerzTransaction,
} from "@/lib/payments/sslcommerz";
import { finalizeSslcommerzOrder } from "@/lib/payments/sslcommerz-orders";
import { resolveSslcommerzCredentials } from "@/lib/settings/credentials";
import type {
  CheckoutPaymentScope,
  GatewayPaymentCheck,
} from "@/lib/payments/checkout-payment-check";

/**
 * Where an SSLCommerz payment stands, in three words: the money was taken
 * (`paid`), it never will be (`failed`), or not yet (`pending` — a session
 * the payer has not finished, or nothing recorded under the `tran_id` yet).
 */
export type SslcommerzPaymentState = "paid" | "pending" | "failed";

/** Refuses an SSLCommerz checkout payment while the store has it switched off. */
export function assertSslcommerzEnabled(settings: SettingsDocument): void {
  if (!settings.payment?.sslcommerz?.enabled) {
    throw new ValidationError("SSLCommerz is disabled");
  }
}

/** The store's SSLCommerz credentials: saved settings first, then `.env`. */
export function sslcommerzCredentialsFor(
  settings: SettingsDocument,
): SslcommerzCredentials {
  return getSslcommerzCredentials(
    resolveSslcommerzCredentials(settings.payment?.sslcommerz),
  );
}

/**
 * One `tran_id`'s payment as SSLCommerz itself reports it — never as the
 * return or the IPN posted it.
 *
 * With a `val_id` (the return and the IPN carry one) the validation API is
 * asked, and its `tran_id` must be ours. Without one (a verify with nothing
 * but the `tran_id`, the expiry sweep) the transaction query lists every try
 * under the `tran_id`; a paid one is then read again through the validation
 * API, which is the record the docs hold authoritative.
 */
export async function readSslcommerzPayment(params: {
  creds: SslcommerzCredentials;
  tranId: string;
  valId?: string;
}): Promise<{
  state: SslcommerzPaymentState;
  status: string;
  transaction?: SslcommerzTransaction;
}> {
  const { creds, tranId } = params;

  if (params.valId) {
    const transaction = await validateSslcommerzPayment({
      creds,
      valId: params.valId,
    });
    const status = String(transaction.status || "").toUpperCase();
    // INVALID_TRANSACTION carries no tran_id: the val_id is simply unknown.
    if (status !== "INVALID_TRANSACTION" && transaction.tran_id !== tranId) {
      throw new ValidationError("SSLCommerz transaction id mismatch");
    }
    return {
      state: isSslcommerzPaidStatus(status)
        ? "paid"
        : isSslcommerzClosedStatus(status)
          ? "failed"
          : "pending",
      status,
      transaction: status === "INVALID_TRANSACTION" ? undefined : transaction,
    };
  }

  const query = await querySslcommerzTransaction({ creds, tranId });
  const elements = (query.element ?? []).filter(
    (element) => !element.tran_id || element.tran_id === tranId,
  );
  const paid = elements.find((element) => isSslcommerzPaidStatus(element.status));
  if (paid) {
    const transaction = paid.val_id
      ? await validateSslcommerzPayment({ creds, valId: paid.val_id })
      : paid;
    const status = String(transaction.status || "").toUpperCase();
    if (transaction.tran_id && transaction.tran_id !== tranId) {
      throw new ValidationError("SSLCommerz transaction id mismatch");
    }
    return {
      state: isSslcommerzPaidStatus(status) ? "paid" : "pending",
      status,
      transaction,
    };
  }

  // Every try closed is a session that will not be paid; a PENDING one, or
  // none at all yet, may still be.
  const closed =
    elements.length > 0 &&
    elements.every((element) => isSslcommerzClosedStatus(element.status));
  const latest = elements[0];
  return {
    state: closed ? "failed" : "pending",
    status: String(latest?.status || "NOT_FOUND").toUpperCase(),
    transaction: latest,
  };
}

/**
 * A checkout's SSLCommerz payment, read from SSLCommerz by our `tran_id`, and
 * its settlement (`finalizeSslcommerzOrder`: the attempt or the pending order
 * behind the `tran_id`, in the caller's scope).
 *
 * The one core behind the web verify route, the IPN, the shopper app's
 * redirect verify and the expiry probe. Only `paid` settles: the finalizer
 * proves the payment again before it writes anything.
 */
export async function checkSslcommerzPayment(
  params: {
    tranId: string;
    valId?: string;
    settings: SettingsDocument;
  } & CheckoutPaymentScope,
): Promise<
  GatewayPaymentCheck<SslcommerzPaymentState> & {
    status: string;
    transaction?: SslcommerzTransaction;
  }
> {
  const { tranId, settings } = params;
  const reading = await readSslcommerzPayment({
    creds: sslcommerzCredentialsFor(settings),
    tranId,
    valId: params.valId,
  });

  return {
    state: reading.state,
    status: reading.status,
    transaction: reading.transaction,
    settle: async () => {
      if (reading.state !== "paid" || !reading.transaction) {
        throw new ValidationError(
          `SSLCommerz transaction not valid: ${reading.status}`,
        );
      }
      return finalizeSslcommerzOrder({
        tranId,
        transaction: reading.transaction,
        settings,
        sessionUserId: params.sessionUserId,
        cartSessionId: params.cartSessionId,
        customerEmail: params.customerEmail,
      });
    },
  };
}
