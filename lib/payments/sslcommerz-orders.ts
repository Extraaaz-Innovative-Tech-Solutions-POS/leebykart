import { Order, PaymentTransaction } from "@/models";
import { ValidationError } from "@/lib/api/errors";
import {
  buildSslcommerzRefundTransId,
  getSslcommerzCredentials,
  isSslcommerzPaidStatus,
  refundSslcommerzPayment,
  toSslcommerzMinorUnits,
  type SslcommerzTransaction,
} from "@/lib/payments/sslcommerz";
import { resolveSslcommerzCredentials } from "@/lib/settings/credentials";
import { gatewayFeeUpdate, sslcommerzFee } from "@/lib/payments/gateway-fee";
import {
  amountDueNow,
  type SettingsDocument,
} from "@/lib/payments/finalize-order";
import {
  finalizeCapturedAttempt,
  findAttemptByGatewayRef,
} from "@/lib/payments/finalize-attempt";
import { auditOrderPaymentRisk, systemActor } from "@/lib/orders/audit-order";
import { byGatewayRef } from "@/lib/payments/gateway-refs";

type FinalizeSslcommerzOrderParams = {
  tranId: string;
  /** What the validation API (or the transaction query) answered. */
  transaction: SslcommerzTransaction;
  settings: SettingsDocument;
  sessionUserId?: string;
  cartSessionId?: string;
  customerEmail?: string;
};

/** SSLCommerz's risk flag on a payment, when it raised one. */
export function sslcommerzRisk(
  transaction: Pick<SslcommerzTransaction, "risk_level" | "risk_title">,
): { level: number; title?: string } | undefined {
  const level = Number(transaction.risk_level);
  if (!Number.isFinite(level) || level < 1) return undefined;
  const title = String(transaction.risk_title || "").trim().slice(0, 200);
  return { level, ...(title ? { title } : {}) };
}

/**
 * Proves a validated SSLCommerz payment is the one a record is waiting for —
 * paid, under our `tran_id`, in the record's currency, for exactly what it
 * owes — and answers what the order is to be written with. Throws a
 * ValidationError on any doubt. Shared by checkout, the Pay now link and a
 * pre-order balance, which each bring their own `tran_id` and figure.
 */
export function provenSslcommerzPayment(params: {
  transaction: SslcommerzTransaction;
  tranId: string;
  /** The currency the record was asked in (its snapshot, not today's default). */
  currency: string;
  /** What SSLCommerz must have collected, in major units. */
  amount: number;
}) {
  const { transaction } = params;
  const status = String(transaction.status || "").toUpperCase();
  if (!isSslcommerzPaidStatus(status)) {
    throw new ValidationError(
      `SSLCommerz transaction not valid: ${status || "unknown"}`,
    );
  }

  const tranId = String(transaction.tran_id || "");
  if (!tranId || tranId !== params.tranId) {
    throw new ValidationError("SSLCommerz transaction id mismatch");
  }

  // `amount` is what SSLCommerz converted to BDT; the session's own currency
  // and amount are `currency_type` and `currency_amount`, and those are what
  // the record was asked for.
  const chargedCurrency = String(
    transaction.currency_type || transaction.currency || "",
  ).toUpperCase();
  if (chargedCurrency !== params.currency.toUpperCase()) {
    throw new ValidationError("SSLCommerz currency mismatch");
  }
  const chargedAmount = toSslcommerzMinorUnits(
    transaction.currency_amount ?? transaction.amount,
  );
  if (chargedAmount !== Math.round(params.amount * 100)) {
    throw new ValidationError("SSLCommerz amount mismatch");
  }

  // The bank's id is what a refund is asked for by, so a payment without one
  // could be recorded but never sent back.
  const bankTranId = String(transaction.bank_tran_id || "").trim();
  const valId = String(transaction.val_id || "").trim();
  if (!bankTranId || !valId) {
    throw new ValidationError(
      "SSLCommerz validation is missing its bank transaction id",
    );
  }

  const risk = sslcommerzRisk(transaction);
  return {
    bankTranId,
    // The columns every SSLCommerz payment is recorded with; the caller adds
    // the `tran_id` field its record keeps it under.
    paymentUpdate: {
      sslcommerzValId: valId,
      sslcommerzBankTranId: bankTranId,
      ...(risk ? { sslcommerzRisk: risk } : {}),
      ...gatewayFeeUpdate(sslcommerzFee(transaction)),
    },
  };
}

/**
 * Settles the order behind a validated SSLCommerz payment.
 *
 * The validation already took the money — SSLCommerz charges before it sends
 * the payer back — so this is not `capturesOnVerify`: a payment that lands on
 * a cancelled order or a closed attempt is real money and is refunded.
 */
export async function finalizeSslcommerzOrder(
  params: FinalizeSslcommerzOrderParams,
) {
  const result = await finalizeCapturedAttempt({
    // Attempt first, then the pending order a pre-attempt checkout wrote —
    // both are asked whatever the rollout flag says (`finalize-attempt.ts`).
    findAttempt: (scope) =>
      findAttemptByGatewayRef("sslcommerzTranId", params.tranId, scope),
    orderPrefix: params.settings.orders?.prefix,
    provider: {
      paymentMethod: "sslcommerz",
      label: "SSLCommerz",
      recoveryGateway: "sslcommerz",
    },
    findOrder: (scope) =>
      Order.findOne({ ...scope, ...byGatewayRef("sslcommerzTranId", params.tranId) }),
    notFoundMessage: "Order not found for SSLCommerz transaction",
    // The order was paid some other way first — a Pay now link, a retry —
    // and this session was paid too: that second payment is sent back.
    onAlreadyPaid: (order) =>
      refundDuplicateSslcommerzPayment({
        order,
        transaction: params.transaction,
        settings: params.settings,
      }),
    verify: (order) => {
      if (params.tranId !== order.sslcommerzTranId) {
        throw new ValidationError("SSLCommerz transaction id mismatch");
      }
      // The currency snapshotted on the order at checkout, not today's
      // store default.
      const proven = provenSslcommerzPayment({
        transaction: params.transaction,
        tranId: params.tranId,
        currency: String(
          order.currency || params.settings.general?.defaultCurrency || "BDT",
        ),
        amount: amountDueNow(order),
      });
      return {
        paymentId: proven.bankTranId,
        // Everything a refund, the ledger and support need, in the write that
        // marks the order paid: an attempt becomes an order with only these.
        paymentUpdate: {
          sslcommerzTranId: params.tranId,
          ...proven.paymentUpdate,
        },
        auditTransactionId: proven.bankTranId,
      };
    },
    settings: params.settings,
    sessionUserId: params.sessionUserId,
    cartSessionId: params.cartSessionId,
    customerEmail: params.customerEmail,
  });

  if (!result.alreadyPaid) {
    await reportSslcommerzRisk(result, params.transaction);
  }
  return result;
}

/**
 * A risky payment, told once, on the write that settled it: a note on the
 * order's timeline and a notice to the admins. The owner's rule is that the
 * order stays paid and nothing is held back from fulfilment — the person who
 * ships it is simply asked to look first.
 */
export async function reportSslcommerzRisk(
  order: { orderId: string; orderNumber: string },
  transaction: SslcommerzTransaction,
) {
  const risk = sslcommerzRisk(transaction);
  if (!risk) return;

  await auditOrderPaymentRisk(
    systemActor(),
    { _id: order.orderId, orderNumber: order.orderNumber },
    { gatewayLabel: "SSLCommerz", level: risk.level, title: risk.title },
  );

  const { notifyAdminsPaymentAnomaly } = await import(
    "@/lib/notifications/notifications"
  );
  await notifyAdminsPaymentAnomaly({
    title: "SSLCommerz flagged a payment as risky",
    message: `SSLCommerz took the payment for order #${order.orderNumber} but marked it risky${
      risk.title ? ` (${risk.title})` : ""
    }. The order is paid and can be fulfilled; check it before you ship.`,
    dedupeKey: `sslcommerz:risk:${String(transaction.tran_id || order.orderId)}`,
    link: `/admin/orders/${order.orderId}`,
  }).catch((error) =>
    console.error("Failed to report a risky SSLCommerz payment:", error),
  );
}

/**
 * Send back an SSLCommerz payment that landed on an order already paid by a
 * different payment, and say so — `refundDuplicatePayLinkCharge`'s rule: only
 * a payment the order did not record is a duplicate. The same payment heard
 * twice (the IPN and the payer's verify) is the payment the order was paid
 * with, and refunding it would send that back.
 *
 * The refund's key is derived from the bank's id, so asking twice asks for the
 * same refund; and once the duplicate is on the books it is not asked again.
 */
export async function refundDuplicateSslcommerzPayment(params: {
  order: { _id: unknown; orderNumber?: string; paymentId?: string | null };
  transaction: SslcommerzTransaction;
  settings: SettingsDocument;
}): Promise<void> {
  const { order, transaction } = params;
  const bankTranId = String(transaction.bank_tran_id || "").trim();
  const recorded = String(order.paymentId || "");
  if (!bankTranId || !recorded || recorded === bankTranId) return;
  if (!isSslcommerzPaidStatus(transaction.status)) return;

  const dedupeKey = `sslcommerz-duplicate:${bankTranId}`;
  if (await PaymentTransaction.exists({ "metadata.dedupeKey": dedupeKey })) return;

  const currency = String(
    transaction.currency_type || transaction.currency || "BDT",
  ).toUpperCase();
  const amount = Number(transaction.currency_amount ?? transaction.amount) || 0;
  let refunded = false;
  try {
    const sslcommerz = params.settings.payment?.sslcommerz;
    if (sslcommerz?.enabled && amount > 0) {
      await refundSslcommerzPayment({
        creds: getSslcommerzCredentials(resolveSslcommerzCredentials(sslcommerz)),
        bankTranId,
        refundTransId: buildSslcommerzRefundTransId(dedupeKey),
        amount,
        remarks: `Duplicate payment on order ${order.orderNumber || ""}`.trim(),
      });
      refunded = true;
    }
  } catch (error) {
    console.error("Failed to refund a duplicate SSLCommerz payment:", error);
  }

  const { recordChargeFailure } = await import(
    "@/lib/payments/payment-transactions"
  );
  // `cancelled`, not `failed`: the payment worked, the money simply did not
  // stay. A charge that collected nothing, not a refund on the order — which
  // would tell the ledger the shopper had money back for goods.
  await recordChargeFailure({
    provider: "sslcommerz",
    paymentMethod: "sslcommerz",
    orderId: order._id,
    orderNumber: order.orderNumber,
    externalId: bankTranId,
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
      ? "Duplicate SSLCommerz payment refunded"
      : "Duplicate SSLCommerz payment needs a refund",
    message: refunded
      ? `Order ${order.orderNumber} was already paid (${recorded}). A second SSLCommerz payment ${bankTranId} of ${amount} ${currency} arrived and has been refunded.`
      : `Order ${order.orderNumber} was already paid (${recorded}). A second SSLCommerz payment ${bankTranId} of ${amount} ${currency} arrived and could not be refunded automatically. Refund it from the SSLCommerz merchant panel.`,
    dedupeKey,
    link: `/admin/orders/${String(order._id)}`,
  }).catch((error) =>
    console.error("Failed to report a duplicate SSLCommerz payment:", error),
  );
}

/** The checkout a `tran_id` was opened for: an attempt, or a pending order. */
export interface SslcommerzCheckoutRecord {
  kind: "attempt" | "order";
  id: string;
  /** "" for an attempt that is not an order yet. */
  orderNumber: string;
  cartId?: unknown;
  /** The order an attempt became, once it did. */
  orderId?: string;
}

/**
 * Finds what a `tran_id` belongs to — the attempt first, then the order, as
 * the finalizer looks. `customerId` scopes a signed-in shopper's lookup to
 * their own checkouts.
 */
export async function findSslcommerzCheckout(
  tranId: string,
  scope: { customerId?: string } = {},
): Promise<SslcommerzCheckoutRecord | null> {
  if (!tranId) return null;
  const attempt = await findAttemptByGatewayRef("sslcommerzTranId", tranId, {
    paymentMethod: "sslcommerz",
    ...(scope.customerId ? { customerId: scope.customerId } : {}),
  });
  if (attempt) {
    const orderId = attempt.finalize?.orderId
      ? String(attempt.finalize.orderId)
      : undefined;
    return {
      kind: "attempt",
      id: String(attempt._id),
      orderNumber: attempt.finalize?.orderNumber || "",
      cartId: attempt.cartId,
      ...(orderId ? { orderId } : {}),
    };
  }
  const order = await Order.findOne({
    paymentMethod: "sslcommerz",
    ...byGatewayRef("sslcommerzTranId", tranId),
    ...(scope.customerId ? { customerId: scope.customerId } : {}),
  })
    .select("_id orderNumber checkoutCartId")
    .lean<{ _id: unknown; orderNumber?: string; checkoutCartId?: unknown } | null>();
  if (!order) return null;
  return {
    kind: "order",
    id: String(order._id),
    orderNumber: order.orderNumber || "",
    cartId: order.checkoutCartId,
    orderId: String(order._id),
  };
}

/**
 * A try SSLCommerz says will not be paid (FAILED, CANCELLED, EXPIRED,
 * UNATTEMPTED), recorded the way Razorpay's `payment.failed` is: on the
 * attempt's tries, as a refused charge for the card-testing counters, and on
 * the checkout's payment timeline. Recorded, never acted on — the shopper
 * usually tries again.
 */
export async function recordSslcommerzFailure(params: {
  record: SslcommerzCheckoutRecord;
  tranId: string;
  status: string;
  transaction?: SslcommerzTransaction;
  source: "webhook" | "return" | "reconcile";
}) {
  const { record, transaction } = params;
  const status = String(params.status || "").toUpperCase();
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
    await recordAttemptFailure(record.id, status.toLowerCase());
  }
  await recordChargeFailure({
    provider: "sslcommerz",
    paymentMethod: "sslcommerz",
    externalId: transaction?.val_id || params.tranId,
    amount: Number(transaction?.currency_amount ?? transaction?.amount) || undefined,
    currency: transaction?.currency_type || transaction?.currency || "BDT",
    failureCode: status,
    gatewayMessage: transaction?.error || undefined,
    source: params.source,
    status: status === "CANCELLED" ? "cancelled" : "failed",
    ...(record.kind === "order"
      ? { orderId: record.id, orderNumber: record.orderNumber }
      : { checkoutAttemptId: record.id }),
    dedupeKey: `sslcommerz:${status.toLowerCase()}:${params.tranId}:${
      transaction?.val_id || ""
    }`,
    metadata: { sslcommerzTranId: params.tranId },
  });
  await recordCheckoutPaymentEvent({
    cartId: record.cartId,
    gateway: "sslcommerz",
    status: status === "CANCELLED" ? "cancelled" : "failed",
    message: transaction?.error || status,
    paymentId: params.tranId,
  });
}
