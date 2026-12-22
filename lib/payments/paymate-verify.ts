import { ValidationError } from "@/lib/api/errors";
import type { SettingsDocument } from "@/lib/payments/finalize-order";
import {
  getPaymateCredentials,
  getPaymatePayment,
  isPaymateClosedStatus,
  isPaymatePaidStatus,
  paymateGatewayCode,
  paymateMoneyRefusal,
  type PaymateCredentials,
  type PaymatePayment,
} from "@/lib/payments/paymate";
import {
  finalizePaymateOrder,
  reportPaymateGatewayProblem,
} from "@/lib/payments/paymate-orders";
import { resolvePaymateCredentials } from "@/lib/settings/credentials";
import type {
  CheckoutPaymentScope,
  GatewayPaymentCheck,
} from "@/lib/payments/checkout-payment-check";

/**
 * Where a PayMate payment stands for this store, in three words: the money
 * was taken (`paid`), it never will be on this payment (`failed`), or not yet
 * (`pending`).
 */
export type PaymatePaymentState = "paid" | "pending" | "failed";

export type PaymateGatewayProblem =
  | "sandbox_refused"
  | "unknown_gateway_refused"
  | "unknown_gateway_accepted";

/** Refuses a PayMate payment while the store has it switched off. */
export function assertPaymateEnabled(settings: SettingsDocument): void {
  if (!settings.payment?.paymate?.enabled) {
    throw new ValidationError("PayMate is disabled");
  }
}

/** The store's PayMate credentials: saved settings first, then `.env`. */
export function paymateCredentialsFor(settings: SettingsDocument): PaymateCredentials {
  return getPaymateCredentials(resolvePaymateCredentials(settings.payment?.paymate));
}

/**
 * One payment as PayMate reports it now — never as the return or a webhook
 * posted it — and what it means under the store's mode.
 *
 * In live mode a Sandbox payment is `failed` (no money moved), and a payment
 * that does not name its gateway is `pending` with a problem to report: it
 * may be real money, but it cannot be told from a Sandbox one.
 */
export async function readPaymatePayment(params: {
  creds: PaymateCredentials;
  paymentId: string;
  tranId: string;
}): Promise<{
  state: PaymatePaymentState;
  status: string;
  payment: PaymatePayment;
  problem?: PaymateGatewayProblem;
}> {
  const { creds, paymentId, tranId } = params;
  const payment = await getPaymatePayment({ creds, paymentId });
  if (String(payment.id || "") !== paymentId) {
    throw new ValidationError("PayMate payment id mismatch");
  }
  if (payment.reference && payment.reference !== tranId) {
    throw new ValidationError("PayMate reference mismatch");
  }

  const status = String(payment.status || "").toLowerCase();
  if (!isPaymatePaidStatus(status)) {
    return {
      state: isPaymateClosedStatus(status) ? "failed" : "pending",
      status: status || "unknown",
      payment,
    };
  }

  const refusal = paymateMoneyRefusal(payment, creds.mode);
  if (refusal === "sandbox") {
    return { state: "failed", status: "sandbox_refused", payment, problem: "sandbox_refused" };
  }
  if (refusal === "unknown_gateway") {
    return { state: "pending", status, payment, problem: "unknown_gateway_refused" };
  }
  return {
    state: "paid",
    status,
    payment,
    ...(paymateGatewayCode(payment) ? {} : { problem: "unknown_gateway_accepted" as const }),
  };
}

/**
 * A checkout's PayMate payment, read back by the id a webhook named, and its
 * settlement (`finalizePaymateOrder`, in the caller's scope).
 *
 * The one core behind the webhook, the payer's verify and the expiry sweep.
 * Only `paid` settles: the finalizer proves the payment again before it
 * writes anything.
 */
export async function checkPaymatePayment(
  params: {
    tranId: string;
    paymentId: string;
    settings: SettingsDocument;
  } & CheckoutPaymentScope,
): Promise<
  GatewayPaymentCheck<PaymatePaymentState> & {
    status: string;
    payment: PaymatePayment;
  }
> {
  const { tranId, paymentId, settings } = params;
  const reading = await readPaymatePayment({
    creds: paymateCredentialsFor(settings),
    paymentId,
    tranId,
  });
  if (reading.problem) {
    await reportPaymateGatewayProblem({ paymentId, tranId, problem: reading.problem });
  }

  return {
    state: reading.state,
    status: reading.status,
    payment: reading.payment,
    settle: async () => {
      if (reading.state !== "paid") {
        throw new ValidationError(`PayMate payment not valid: ${reading.status}`);
      }
      return finalizePaymateOrder({
        tranId,
        paymentId,
        payment: reading.payment,
        settings,
        sessionUserId: params.sessionUserId,
        cartSessionId: params.cartSessionId,
        customerEmail: params.customerEmail,
      });
    },
  };
}
