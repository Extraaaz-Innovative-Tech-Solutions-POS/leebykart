import { ValidationError } from "@/lib/api/errors";
import type { SettingsDocument } from "@/lib/payments/finalize-order";
import {
  bkashPaymentState,
  queryBkashPayment,
  type BkashPayment,
} from "@/lib/payments/bkash";
import { withBkashToken } from "@/lib/payments/bkash-token";
import {
  bkashCredentialsFor,
  finalizeBkashOrder,
} from "@/lib/payments/bkash-orders";
import type {
  CheckoutPaymentScope,
  GatewayPaymentCheck,
} from "@/lib/payments/checkout-payment-check";

/**
 * Where a bKash payment stands before anything moves: `completed` (executed
 * already), `failed` (cancelled, failed, expired), or `pending` — opened, and
 * perhaps approved by the payer, but not executed. Query never says which of
 * the last two a payment is; only an Execute finds out.
 */
export type BkashPaymentCheckState = "completed" | "pending" | "failed";

/** Refuses a bKash checkout payment while the store has it switched off. */
export function assertBkashEnabled(settings: SettingsDocument): void {
  if (!settings.payment?.bkash?.enabled) {
    throw new ValidationError("bKash is disabled");
  }
}

/** Whether a settlement's refusal is only "not executed yet" — the payer has not approved. */
export function isBkashNotCompleted(error: unknown): boolean {
  return (
    error instanceof ValidationError &&
    error.message.startsWith("bKash payment not completed")
  );
}

/**
 * Where a payment a settlement refused as "not completed" stands: `failed`
 * when bKash's own status says it never will be (cancelled, failed, expired),
 * `pending` while the payer may still approve it.
 */
export function bkashNotCompletedState(error: unknown): "pending" | "failed" {
  const status = error instanceof Error ? error.message.split(":").pop() || "" : "";
  return /cancel|fail|expire|declin/i.test(status) ? "failed" : "pending";
}

/**
 * A checkout's bKash payment, read with Query by its `paymentID`, and its
 * settlement (`finalizeBkashOrder` in `execute` mode: the attempt or order
 * behind the payment is found FIRST, in the caller's scope, and only then is
 * the payment executed — never for a checkout that can no longer take it).
 *
 * The core of the web verify route and the shopper app's redirect verify.
 */
export async function checkBkashPayment(
  params: { paymentID: string; settings: SettingsDocument } & CheckoutPaymentScope,
): Promise<
  GatewayPaymentCheck<BkashPaymentCheckState> & { payment: BkashPayment }
> {
  const { paymentID, settings } = params;
  const creds = bkashCredentialsFor(settings);
  const payment = await withBkashToken(creds, (token) =>
    queryBkashPayment({ creds, token, paymentID }),
  );
  return {
    state: bkashPaymentState(payment),
    payment,
    settle: () =>
      finalizeBkashOrder({
        paymentID,
        settings,
        mode: "execute",
        sessionUserId: params.sessionUserId,
        cartSessionId: params.cartSessionId,
        customerEmail: params.customerEmail,
      }),
  };
}
