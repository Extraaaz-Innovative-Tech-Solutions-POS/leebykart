import { CheckoutAttempt, CHECKOUT_ATTEMPT_STATUS, Order, PaymentTransaction } from "@/models";
import { PAYMENT_STATUS } from "@/config/app.config";
import { ValidationError } from "@/lib/api/errors";
import {
  buildPaymateRefundKey,
  getPaymateCredentials,
  isPaymatePaidStatus,
  paymateMoneyRefusal,
  refundPaymatePayment,
  toPaymateMinor,
  type PaymateMode,
  type PaymatePayment,
} from "@/lib/payments/paymate";
import { resolvePaymateCredentials } from "@/lib/settings/credentials";
import {
  amountDueNow,
  type SettingsDocument,
} from "@/lib/payments/finalize-order";
import {
  finalizeCapturedAttempt,
  findAttemptByGatewayRef,
} from "@/lib/payments/finalize-attempt";
import { byGatewayRef } from "@/lib/payments/gateway-refs";

/**
 * Mirrors lib/payments/sslcommerz-orders.ts, without risk flags and fees:
 * PayMate's guide names neither, and an unreported fee writes no keys rather
 * than guessed ones (the rule gateway-fee.ts applies to Pesapal and ioTec).
 */

/** Which payments count as money for this store — see `PaymateMode`. */
export function paymateModeOf(settings: SettingsDocument): PaymateMode {
  return resolvePaymateCredentials(settings.payment?.paymate).mode;
}

/**
 * Proves a PayMate payment is the one a record is waiting for — succeeded,
 * the payment we asked for, under our reference, in the record's currency,
 * for exactly what it owes, and money this store counts — or throws a
 * ValidationError.
 */
export function provenPaymatePayment(params: {
  payment: PaymatePayment;
  paymentId: string;
  tranId: string;
  /** The currency the record was asked in (its snapshot, not today's default). */
  currency: string;
  /** What PayMate must have collected, in major units. */
  amount: number;
  mode: PaymateMode;
}): void {
  const { payment } = params;
  if (!isPaymatePaidStatus(payment.status)) {
    throw new ValidationError(`PayMate payment not succeeded: ${payment.status || "unknown"}`);
  }
  if (String(payment.id || "") !== params.paymentId) {
    throw new ValidationError("PayMate payment id mismatch");
  }
  if (payment.reference && payment.reference !== params.tranId) {
    throw new ValidationError("PayMate reference mismatch");
  }
  if (String(payment.currency || "").toUpperCase() !== params.currency.toUpperCase()) {
    throw new ValidationError("PayMate currency mismatch");
  }
  if (Number(payment.amount_minor) !== toPaymateMinor(params.amount)) {
    throw new ValidationError("PayMate amount mismatch");
  }
  const refusal = paymateMoneyRefusal(payment, params.mode);
  if (refusal === "sandbox") {
    throw new ValidationError("PayMate Sandbox payment refused in live mode");
  }
  if (refusal === "unknown_gateway") {
    throw new ValidationError("PayMate payment does not name its gateway");
  }
}

/**
 * Settles the order behind a succeeded PayMate payment.
 *
 * Not `capturesOnVerify`: a payment that lands on a cancelled order or a
 * closed attempt is real money and is refunded.
 */
export async function finalizePaymateOrder(params: {
  tranId: string;
  paymentId: string;
  payment: PaymatePayment;
  settings: SettingsDocument;
  sessionUserId?: string;
  cartSessionId?: string;
  customerEmail?: string;
}) {
  const mode = paymateModeOf(params.settings);
  return finalizeCapturedAttempt({
    findAttempt: (scope) =>
      findAttemptByGatewayRef("paymateTranId", params.tranId, scope),
    orderPrefix: params.settings.orders?.prefix,
    provider: {
      paymentMethod: "paymate",
      label: "PayMate",
      recoveryGateway: "paymate",
    },
    findOrder: (scope) =>
      Order.findOne({ ...scope, ...byGatewayRef("paymateTranId", params.tranId) }),
    notFoundMessage: "Order not found for PayMate payment",
    // The order was paid some other way first — a Pay now link, a retry —
    // and this payment was taken too: it is sent back.
    onAlreadyPaid: (order) =>
      refundDuplicatePaymatePayment({
        order,
        paymentId: params.paymentId,
        payment: params.payment,
        settings: params.settings,
      }),
    verify: (order) => {
      if (params.tranId !== order.paymateTranId) {
        throw new ValidationError("PayMate reference mismatch");
      }
      provenPaymatePayment({
        payment: params.payment,
        paymentId: params.paymentId,
        tranId: params.tranId,
        currency: String(
          order.currency || params.settings.general?.defaultCurrency || "ETB",
        ),
        amount: amountDueNow(order),
        mode,
      });
      return {
        paymentId: params.paymentId,
        paymentUpdate: {
          paymateTranId: params.tranId,
          paymatePaymentId: params.paymentId,
        },
        auditTransactionId: params.paymentId,
      };
    },
    settings: params.settings,
    sessionUserId: params.sessionUserId,
    cartSessionId: params.cartSessionId,
    customerEmail: params.customerEmail,
  });
}

/**
 * Sends back a PayMate payment that landed on an order already paid by a
 * different payment, and says so. The same payment heard twice (the webhook
 * and the payer's verify) is the one the order was paid with and stays.
 *
 * The refund's key is derived from the payment id, so asking twice asks for
 * the same refund; and once the duplicate is on the books it is not asked
 * again.
 */
export async function refundDuplicatePaymatePayment(params: {
  order: { _id: unknown; orderNumber?: string; paymentId?: string | null };
  paymentId: string;
  payment: PaymatePayment;
  settings: SettingsDocument;
}): Promise<void> {
  const { order, paymentId, payment } = params;
  const recorded = String(order.paymentId || "");
  if (!paymentId || !recorded || recorded === paymentId) return;
  if (!isPaymatePaidStatus(payment.status)) return;

  const dedupeKey = `paymate-duplicate:${paymentId}`;
  if (await PaymentTransaction.exists({ "metadata.dedupeKey": dedupeKey })) return;

  const currency = String(payment.currency || "ETB").toUpperCase();
  const amount = (Number(payment.amount_minor) || 0) / 100;
  let refunded = false;
  try {
    const paymate = params.settings.payment?.paymate;
    if (paymate?.enabled && amount > 0) {
      await refundPaymatePayment({
        creds: getPaymateCredentials(resolvePaymateCredentials(paymate)),
        paymentId,
        amount,
        reason: `Duplicate payment on order ${order.orderNumber || ""}`.trim(),
        idempotencyKey: buildPaymateRefundKey(dedupeKey),
      });
      refunded = true;
    }
  } catch (error) {
    console.error("Failed to refund a duplicate PayMate payment:", error);
  }

  const { recordChargeFailure } = await import(
    "@/lib/payments/payment-transactions"
  );
  // `cancelled`, not `failed`: the payment worked, the money simply did not
  // stay.
  await recordChargeFailure({
    provider: "paymate",
    paymentMethod: "paymate",
    orderId: order._id,
    orderNumber: order.orderNumber,
    externalId: paymentId,
    amount,
    currency,
    status: "cancelled",
    failureCode: "duplicate_payment",
    gatewayMessage: refunded
      ? "Paid twice; this payment was refunded automatically."
      : "Paid twice; the automatic refund failed.",
    source: "webhook",
    dedupeKey,
  });

  const { notifyAdminsPaymentAnomaly } = await import(
    "@/lib/notifications/notifications"
  );
  await notifyAdminsPaymentAnomaly({
    title: refunded
      ? "Duplicate PayMate payment refunded"
      : "Duplicate PayMate payment needs a refund",
    message: refunded
      ? `Order ${order.orderNumber} was already paid (${recorded}). A second PayMate payment ${paymentId} of ${amount} ${currency} arrived and has been refunded.`
      : `Order ${order.orderNumber} was already paid (${recorded}). A second PayMate payment ${paymentId} of ${amount} ${currency} arrived and could not be refunded automatically. Refund it from the PayMate merchant portal.`,
    dedupeKey,
    link: `/admin/orders/${String(order._id)}`,
  }).catch((error) =>
    console.error("Failed to report a duplicate PayMate payment:", error),
  );
}

/** The checkout a reference was opened for: an attempt, or a pending order. */
export interface PaymateCheckoutRecord {
  kind: "attempt" | "order";
  id: string;
  /** "" for an attempt that is not an order yet. */
  orderNumber: string;
  cartId?: unknown;
  /** The order an attempt became, once it did. */
  orderId?: string;
  /** The latest PayMate payment a webhook named for it. */
  paymentId?: string;
}

/**
 * Finds what a reference belongs to — the attempt first, then the order, as
 * the finalizer looks. `customerId` scopes a signed-in shopper's lookup to
 * their own checkouts.
 */
export async function findPaymateCheckout(
  tranId: string,
  scope: { customerId?: string } = {},
): Promise<PaymateCheckoutRecord | null> {
  if (!tranId) return null;
  const attempt = await findAttemptByGatewayRef("paymateTranId", tranId, {
    paymentMethod: "paymate",
    ...(scope.customerId ? { customerId: scope.customerId } : {}),
  });
  if (attempt) {
    const orderId = attempt.finalize?.orderId
      ? String(attempt.finalize.orderId)
      : undefined;
    const paymentId = String(attempt.gateway?.paymatePaymentId || "") || undefined;
    return {
      kind: "attempt",
      id: String(attempt._id),
      orderNumber: attempt.finalize?.orderNumber || "",
      cartId: attempt.cartId,
      ...(orderId ? { orderId } : {}),
      ...(paymentId ? { paymentId } : {}),
    };
  }
  const order = await Order.findOne({
    paymentMethod: "paymate",
    ...byGatewayRef("paymateTranId", tranId),
    ...(scope.customerId ? { customerId: scope.customerId } : {}),
  })
    .select("_id orderNumber checkoutCartId paymatePaymentId")
    .lean<{
      _id: unknown;
      orderNumber?: string;
      checkoutCartId?: unknown;
      paymatePaymentId?: string;
    } | null>();
  if (!order) return null;
  return {
    kind: "order",
    id: String(order._id),
    orderNumber: order.orderNumber || "",
    cartId: order.checkoutCartId,
    orderId: String(order._id),
    ...(order.paymatePaymentId ? { paymentId: order.paymatePaymentId } : {}),
  };
}

/**
 * Keeps the latest payment a webhook named for a checkout that is still open.
 *
 * PayMate finds nothing by our reference — only the webhook says which
 * payment a reference got — so this id is what the payer's verify and the
 * expiry sweep read the payment back by when the webhook that settles it is
 * late. A reference can get more than one payment (a wallet refused, another
 * tried), so the newest wins; a settled record is left alone.
 */
export async function notePaymatePayment(
  record: PaymateCheckoutRecord,
  paymentId: string,
): Promise<void> {
  if (!paymentId || record.paymentId === paymentId) return;
  if (record.kind === "attempt") {
    await CheckoutAttempt.updateOne(
      { _id: record.id, status: CHECKOUT_ATTEMPT_STATUS.OPEN },
      { $set: { "gateway.paymatePaymentId": paymentId } },
    );
  } else {
    await Order.updateOne(
      { _id: record.id, paymentStatus: PAYMENT_STATUS.PENDING },
      { $set: { paymatePaymentId: paymentId } },
    );
  }
  record.paymentId = paymentId;
}

/**
 * A try PayMate says will not be paid, recorded on the attempt's tries, as a
 * refused charge, and on the checkout's payment timeline. Recorded, never
 * acted on — the shopper usually tries again.
 */
export async function recordPaymateFailure(params: {
  record: PaymateCheckoutRecord;
  tranId: string;
  paymentId?: string;
  payment?: PaymatePayment;
  /** PayMate's own status, or why the payment was refused here. */
  status: string;
  source: "webhook" | "return" | "reconcile";
}) {
  const { record, payment } = params;
  const status = String(params.status || "").toLowerCase();
  const cancelled = status === "cancelled";
  const { recordAttemptFailure } = await import(
    "@/lib/checkout/checkout-attempt-store"
  );
  const { recordChargeFailure } = await import(
    "@/lib/payments/payment-transactions"
  );
  const { recordCheckoutPaymentEvent } = await import(
    "@/lib/orders/abandoned-checkouts"
  );

  if (record.kind === "attempt") {
    await recordAttemptFailure(record.id, status);
  }
  await recordChargeFailure({
    provider: "paymate",
    paymentMethod: "paymate",
    externalId: params.paymentId || params.tranId,
    amount: payment?.amount_minor ? Number(payment.amount_minor) / 100 : undefined,
    currency: payment?.currency || "ETB",
    failureCode: status,
    source: params.source,
    status: cancelled ? "cancelled" : "failed",
    ...(record.kind === "order"
      ? { orderId: record.id, orderNumber: record.orderNumber }
      : { checkoutAttemptId: record.id }),
    dedupeKey: `paymate:${status}:${params.tranId}:${params.paymentId || ""}`,
    metadata: { paymateTranId: params.tranId },
  });
  await recordCheckoutPaymentEvent({
    cartId: record.cartId,
    gateway: "paymate",
    status: cancelled ? "cancelled" : "failed",
    message: status,
    paymentId: params.tranId,
  });
}

/**
 * Tells the admins about a payment whose gateway kept it from settling — or,
 * in sandbox mode, one that would have been kept from it in live mode, so the
 * gap shows up while testing rather than on the first real order.
 */
export async function reportPaymateGatewayProblem(params: {
  paymentId: string;
  tranId: string;
  problem: "sandbox_refused" | "unknown_gateway_refused" | "unknown_gateway_accepted";
  link?: string;
}): Promise<void> {
  const { paymentId, tranId, problem } = params;
  const message = {
    sandbox_refused: `PayMate payment ${paymentId} (reference ${tranId}) was taken with PayMate's Sandbox wallet, so no money moved. The store is in live mode, so the order was not marked paid.`,
    unknown_gateway_refused: `PayMate payment ${paymentId} (reference ${tranId}) does not say which wallet took it, so the store cannot tell it from a Sandbox payment and did not mark the order paid. Check the payment in the PayMate merchant portal; if it is real, mark the order paid by hand.`,
    unknown_gateway_accepted: `PayMate payment ${paymentId} (reference ${tranId}) does not say which wallet took it. It was accepted because PayMate is in sandbox mode, but in live mode a payment like this would not be marked paid.`,
  }[problem];
  const { notifyAdminsPaymentAnomaly } = await import(
    "@/lib/notifications/notifications"
  );
  await notifyAdminsPaymentAnomaly({
    title:
      problem === "sandbox_refused"
        ? "PayMate Sandbox payment not accepted"
        : "PayMate payment does not name its wallet",
    message,
    dedupeKey: `paymate-${problem}:${paymentId}`,
    ...(params.link ? { link: params.link } : {}),
  }).catch((error) =>
    console.error("Failed to report a PayMate gateway problem:", error),
  );
}
