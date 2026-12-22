import { Order } from "@/models";
import { ValidationError } from "@/lib/api/errors";
import { isRetryableGatewayError } from "@/lib/payments/gateway-api-error";
import {
  BkashApiError,
  bkashPaymentState,
  executeBkashPayment,
  getBkashCredentials,
  isBkashAlreadyExecuted,
  queryBkashPayment,
  toBkashMinorUnits,
  type BkashCredentials,
  type BkashPayment,
} from "@/lib/payments/bkash";
import { withBkashToken } from "@/lib/payments/bkash-token";
import {
  amountDueNow,
  type SettingsDocument,
} from "@/lib/payments/finalize-order";
import {
  finalizeCapturedAttempt,
  findAttemptByGatewayRef,
} from "@/lib/payments/finalize-attempt";
import { resolveBkashCredentials } from "@/lib/settings/credentials";
import { byGatewayRef } from "@/lib/payments/gateway-refs";

/** The store's bKash credentials: saved settings first, then `.env`. */
export function bkashCredentialsFor(settings: SettingsDocument): BkashCredentials {
  return getBkashCredentials(resolveBkashCredentials(settings.payment?.bkash));
}

/** Codes bKash answers an Execute with when the payer has not approved (yet). */
const NOT_APPROVED_CODES = new Set(["2056", "2060"]);

/**
 * The at-most-once mark on an Execute, kept in the webhook de-duplication
 * ledger (`bkash` / `execute:<paymentID>`): held while one is in flight,
 * settled for good once one was sent and may have gone through, released only
 * when bKash refused it outright (the payer had not approved yet, or a token
 * bKash turned down before it got anywhere). Without it a success page that
 * polls again after a timed-out Execute would send a second one.
 */
function executeMark(paymentID: string) {
  return `execute:${paymentID}`;
}

/**
 * Takes the money for one approved payment — once.
 *
 * What bKash holds is read first: a payment already Completed (an earlier
 * Execute whose answer was lost, the webhook's) is not executed again, and an
 * Initiated one is held to the record's invoice and amount BEFORE any money
 * moves. If the Execute's own answer is lost, or bKash says it was executed
 * already, the payment is read back with Query — a second Execute is never
 * sent. Only `capturesOnVerify` finalizers call this, so a checkout that can
 * no longer take the money never gets here.
 */
export async function executeOrReadBkashPayment(params: {
  creds: BkashCredentials;
  paymentID: string;
  expected: { invoice?: string; amount: number };
}): Promise<BkashPayment> {
  return withBkashToken(params.creds, async (token) => {
    const before = await queryBkashPayment({
      creds: params.creds,
      token,
      paymentID: params.paymentID,
    });
    if (bkashPaymentState(before) !== "pending") return before;

    if (
      params.expected.invoice &&
      before.merchantInvoiceNumber &&
      before.merchantInvoiceNumber !== params.expected.invoice
    ) {
      throw new ValidationError("bKash invoice number mismatch");
    }
    if (
      before.amount !== undefined &&
      toBkashMinorUnits(before.amount) !== Math.round(params.expected.amount * 100)
    ) {
      // The order moved since the payment was opened: taking this amount
      // would record the wrong money. Nothing has been taken yet.
      throw new ValidationError("bKash amount mismatch");
    }

    const {
      acquireWebhookLease,
      completeWebhookLease,
      failWebhookLease,
    } = await import("@/lib/payments/webhook-event-lease");
    const mark = executeMark(params.paymentID);
    const claimed = await acquireWebhookLease({
      provider: "bkash",
      eventId: mark,
      type: "execute",
      objectId: params.paymentID,
    });
    // Sent before, or being sent now: read it again, never send another.
    if (!claimed) {
      return queryBkashPayment({
        creds: params.creds,
        token,
        paymentID: params.paymentID,
      });
    }

    try {
      const executed = await executeBkashPayment({
        creds: params.creds,
        token,
        paymentID: params.paymentID,
      });
      await completeWebhookLease("bkash", mark);
      return executed;
    } catch (error) {
      if (
        isBkashAlreadyExecuted(error) ||
        // No answer, or bKash's own server failing: it may have gone through.
        !(error instanceof BkashApiError) ||
        isRetryableGatewayError(error)
      ) {
        await completeWebhookLease("bkash", mark);
        return queryBkashPayment({
          creds: params.creds,
          token,
          paymentID: params.paymentID,
        });
      }
      // bKash refused it outright — nothing went through, so it may be sent
      // again (once the payer approves, or with a fresh token).
      await failWebhookLease("bkash", mark, error);
      if (error.code && NOT_APPROVED_CODES.has(error.code)) {
        // The payer has not approved it: still where it was.
        return before;
      }
      throw error;
    }
  });
}

/**
 * Proves a bKash payment is the one a record is waiting for — Completed, this
 * payment, our invoice, the record's currency, exactly what it owes — and
 * answers its transaction id. Throws a ValidationError on any doubt. Shared by
 * checkout, the Pay now link and a pre-order balance.
 */
export function provenBkashPayment(params: {
  payment: BkashPayment;
  paymentID?: string;
  invoice?: string;
  currency: string;
  amount: number;
}): { trxID: string } {
  const { payment } = params;
  const state = bkashPaymentState(payment);
  if (state !== "completed") {
    throw new ValidationError(
      `bKash payment not completed: ${payment.transactionStatus || "unknown"}`,
    );
  }
  if (params.paymentID && payment.paymentID && payment.paymentID !== params.paymentID) {
    throw new ValidationError("bKash payment id mismatch");
  }
  if (
    params.invoice &&
    payment.merchantInvoiceNumber &&
    payment.merchantInvoiceNumber !== params.invoice
  ) {
    throw new ValidationError("bKash invoice number mismatch");
  }
  // bKash reports the currency it charged in; a payment without one is
  // taka, the only currency it takes.
  const currency = String(payment.currency || "BDT").toUpperCase();
  if (currency !== params.currency.toUpperCase()) {
    throw new ValidationError("bKash currency mismatch");
  }
  if (toBkashMinorUnits(payment.amount) !== Math.round(params.amount * 100)) {
    throw new ValidationError("bKash amount mismatch");
  }
  const trxID = String(payment.trxID || "").trim();
  if (!trxID) {
    // The transaction id is what a refund is asked for by.
    throw new ValidationError("bKash payment is missing its transaction id");
  }
  return { trxID };
}

type FinalizeBkashOrderParams = {
  paymentID: string;
  settings: SettingsDocument;
  /**
   * `execute`: the payer's return — the approved payment is executed if the
   * checkout can still take it. `settle`: the webhook and the expiry sweep —
   * never an Execute, only a payment bKash already reports Completed.
   */
  mode: "execute" | "settle";
  /** In `settle` mode, the caller's reading (Query or Search), when it has one. */
  reading?: BkashPayment;
  sessionUserId?: string;
  cartSessionId?: string;
  customerEmail?: string;
};

/**
 * Settles the order behind a bKash payment.
 *
 * `capturesOnVerify`: the money moves on Execute, inside `verify`, so a
 * cancelled order, a closed attempt or an order paid another way meanwhile is
 * never executed at all — nothing is taken, so nothing has to be refunded.
 */
export function finalizeBkashOrder(params: FinalizeBkashOrderParams) {
  return finalizeCapturedAttempt({
    // Attempt first, then the pending order a pre-attempt checkout wrote —
    // both are asked whatever the rollout flag says (`finalize-attempt.ts`).
    findAttempt: (scope) =>
      findAttemptByGatewayRef("bkashPaymentId", params.paymentID, scope),
    orderPrefix: params.settings.orders?.prefix,
    provider: {
      paymentMethod: "bkash",
      label: "bKash",
      recoveryGateway: "bkash",
      capturesOnVerify: true,
    },
    findOrder: (scope) =>
      Order.findOne({ ...scope, ...byGatewayRef("bkashPaymentId", params.paymentID) }),
    notFoundMessage: "Order not found for bKash payment",
    verify: async (order) => {
      if (order.bkashPaymentId !== params.paymentID) {
        throw new ValidationError("bKash payment id mismatch");
      }
      const amount = amountDueNow(order);
      const invoice = order.bkashMerchantInvoiceNumber || undefined;
      const creds = bkashCredentialsFor(params.settings);
      const payment =
        params.mode === "execute"
          ? await executeOrReadBkashPayment({
              creds,
              paymentID: params.paymentID,
              expected: { invoice, amount },
            })
          : (params.reading ??
            (await withBkashToken(creds, (token) =>
              queryBkashPayment({ creds, token, paymentID: params.paymentID }),
            )));
      const { trxID } = provenBkashPayment({
        payment,
        paymentID: params.paymentID,
        invoice,
        // The currency snapshotted on the order at checkout.
        currency: String(
          order.currency || params.settings.general?.defaultCurrency || "BDT",
        ),
        amount,
      });
      return {
        paymentId: trxID,
        // Everything a refund and support need, in the write that marks the
        // order paid: an attempt becomes an order with only these.
        paymentUpdate: {
          bkashPaymentId: params.paymentID,
          bkashTrxId: trxID,
          ...(invoice ? { bkashMerchantInvoiceNumber: invoice } : {}),
        },
        auditTransactionId: trxID,
      };
    },
    settings: params.settings,
    sessionUserId: params.sessionUserId,
    cartSessionId: params.cartSessionId,
    customerEmail: params.customerEmail,
  });
}

/** The checkout a bKash payment was opened for: an attempt, or a pending order. */
export interface BkashCheckoutRecord {
  kind: "attempt" | "order";
  id: string;
  /** "" for an attempt that is not an order yet. */
  orderNumber: string;
  paymentID: string;
  invoice?: string;
  cartId?: unknown;
  /** The order an attempt became, once it did. */
  orderId?: string;
}

/**
 * Finds what a bKash payment belongs to — by its `paymentID` (the payer's
 * return) or by our invoice number (the webhook) — the attempt first, then
 * the order, as the finalizer looks. `customerId` scopes a signed-in
 * shopper's lookup to their own checkouts.
 */
export async function findBkashCheckout(
  ref: { paymentID: string } | { invoice: string },
  scope: { customerId?: string } = {},
): Promise<BkashCheckoutRecord | null> {
  const [attemptField, attemptValue]: ["bkashPaymentId" | "bkashMerchantInvoiceNumber", string] =
    "paymentID" in ref
      ? ["bkashPaymentId", ref.paymentID]
      : ["bkashMerchantInvoiceNumber", ref.invoice];
  if (!attemptValue) return null;
  const attempt = await findAttemptByGatewayRef(attemptField, attemptValue, {
    paymentMethod: "bkash",
    ...(scope.customerId ? { customerId: scope.customerId } : {}),
  });
  if (attempt) {
    const paymentID = String(attempt.gateway?.bkashPaymentId || "");
    if (!paymentID) return null;
    const orderId = attempt.finalize?.orderId
      ? String(attempt.finalize.orderId)
      : undefined;
    return {
      kind: "attempt",
      id: String(attempt._id),
      orderNumber: attempt.finalize?.orderNumber || "",
      paymentID,
      invoice: String(attempt.gateway?.bkashMerchantInvoiceNumber || "") || undefined,
      cartId: attempt.cartId,
      ...(orderId ? { orderId } : {}),
    };
  }
  const order = await Order.findOne({
    paymentMethod: "bkash",
    ...byGatewayRef(attemptField, attemptValue),
    ...(scope.customerId ? { customerId: scope.customerId } : {}),
  })
    .select("_id orderNumber checkoutCartId bkashPaymentId bkashMerchantInvoiceNumber")
    .lean<{
      _id: unknown;
      orderNumber?: string;
      checkoutCartId?: unknown;
      bkashPaymentId?: string;
      bkashMerchantInvoiceNumber?: string;
    } | null>();
  if (!order?.bkashPaymentId) return null;
  return {
    kind: "order",
    id: String(order._id),
    orderNumber: order.orderNumber || "",
    paymentID: order.bkashPaymentId,
    invoice: order.bkashMerchantInvoiceNumber || undefined,
    cartId: order.checkoutCartId,
    orderId: String(order._id),
  };
}

/**
 * A payment bKash says will not be paid (cancelled, failed, expired),
 * recorded the way Razorpay's `payment.failed` is: on the attempt's tries, as
 * a refused charge for the card-testing counters, and on the checkout's
 * payment timeline. Recorded, never acted on — the shopper usually tries again.
 */
export async function recordBkashFailure(params: {
  record: BkashCheckoutRecord;
  payment: BkashPayment;
  source: "webhook" | "return" | "reconcile";
}) {
  const { record, payment } = params;
  const status = String(payment.transactionStatus || payment.statusCode || "failed");
  const { recordAttemptFailure } = await import(
    "@/lib/checkout/checkout-attempt-store"
  );
  const { recordChargeFailure } = await import(
    "@/lib/payments/payment-transactions"
  );
  const { recordCheckoutPaymentEvent } = await import(
    "@/lib/orders/abandoned-checkouts"
  );
  const cancelled = /cancel/i.test(status);

  if (record.kind === "attempt") {
    await recordAttemptFailure(record.id, status.toLowerCase());
  }
  await recordChargeFailure({
    provider: "bkash",
    paymentMethod: "bkash",
    externalId: record.paymentID,
    amount: Number(payment.amount) || undefined,
    currency: payment.currency || "BDT",
    failureCode: payment.statusCode && payment.statusCode !== "0000" ? payment.statusCode : status,
    gatewayMessage: payment.statusMessage || undefined,
    source: params.source,
    status: cancelled ? "cancelled" : "failed",
    ...(record.kind === "order"
      ? { orderId: record.id, orderNumber: record.orderNumber }
      : { checkoutAttemptId: record.id }),
    dedupeKey: `bkash:${status.toLowerCase()}:${record.paymentID}`,
    metadata: { bkashPaymentId: record.paymentID },
  });
  await recordCheckoutPaymentEvent({
    cartId: record.cartId,
    gateway: "bkash",
    status: cancelled ? "cancelled" : "failed",
    message: payment.statusMessage || status,
    paymentId: record.paymentID,
  });
}

/** What a bKash webhook notification carries — believed in nothing but its keys. */
export interface BkashNotification {
  trxID?: string;
  merchantInvoiceNumber?: string;
  transactionStatus?: string;
  amount?: string;
  currency?: string;
}

/**
 * Settles the payment a webhook notification names. bKash sends these only
 * for completed payments, and they carry no `paymentID`: the record is found
 * by our invoice number, the transaction is read with Search by its `trxID`,
 * and it is bound to the record's own payment — by the invoice Search reports,
 * or else by Query on the record's `paymentID` naming the same `trxID`. Only
 * then is it settled, never by an Execute.
 *
 * Answers what it did, for the log; throws only what a retry could change.
 */
export async function settleBkashNotification(
  notification: BkashNotification,
  settings: SettingsDocument,
): Promise<"settled" | "ignored" | "unknown_invoice"> {
  const trxID = String(notification.trxID || "").trim();
  const invoice = String(notification.merchantInvoiceNumber || "").trim();
  if (!trxID || !invoice) return "ignored";

  const { bkashInvoiceKind, searchBkashTransaction } = await import(
    "@/lib/payments/bkash"
  );

  // A vendor's boost, plan period or commission: its invoice number is the
  // attempt's own reference, and its payment is read back from the attempt's
  // stored paymentID — never executed from here.
  const { isPlatformPaymentReference } = await import(
    "@/models/platformPayment.model"
  );
  if (isPlatformPaymentReference(invoice)) {
    const { findPlatformPaymentByReference, verifyPlatformPayment } = await import(
      "@/lib/payments/platform-payments"
    );
    const payment = await findPlatformPaymentByReference(invoice);
    if (!payment?.bkashPaymentId) return "unknown_invoice";
    const { paid } = await verifyPlatformPayment(payment, settings, {
      bkashSettleOnly: true,
    });
    return paid ? "settled" : "ignored";
  }

  const kind = bkashInvoiceKind(invoice);

  // A rider's wallet top-up: read back by its stored paymentID, never
  // executed from here — the rider's own read of it does that.
  if (kind === "rider_top_up") {
    const { settleRiderTopUpFromGateway } = await import("@/lib/payments/rider-top-up");
    const result = await settleRiderTopUpFromGateway({
      gateway: "bkash",
      reference: invoice,
      settleOnly: true,
      settings,
    });
    if (!result.handled) return "unknown_invoice";
    return result.topUp?.status === "paid" ? "settled" : "ignored";
  }

  // The payment the invoice number was made for, and how to settle it.
  let target: {
    paymentID: string;
    settle: (reading: BkashPayment) => Promise<unknown>;
  } | null = null;
  if (kind === "checkout") {
    const record = await findBkashCheckout({ invoice });
    if (record) {
      target = {
        paymentID: record.paymentID,
        settle: (reading) =>
          finalizeBkashOrder({
            paymentID: record.paymentID,
            settings,
            mode: "settle",
            reading,
          }),
      };
    }
  } else if (kind === "pay_link") {
    const order = await Order.findOne(byGatewayRef("payLinkBkashInvoiceNumber", invoice))
      .select("payLinkBkashPaymentId")
      .lean<{ payLinkBkashPaymentId?: string } | null>();
    const paymentID = order?.payLinkBkashPaymentId;
    if (paymentID) {
      const { settleOrderPayFromBkash } = await import("@/lib/payments/order-pay");
      target = {
        paymentID,
        settle: (reading) =>
          settleOrderPayFromBkash({ paymentID, mode: "settle", reading, settings }),
      };
    }
  } else if (kind === "preorder_balance") {
    const order = await Order.findOne(byGatewayRef("preorderBalanceBkashInvoiceNumber", invoice))
      .select("preorderBalanceBkashPaymentId")
      .lean<{ preorderBalanceBkashPaymentId?: string } | null>();
    const paymentID = order?.preorderBalanceBkashPaymentId;
    if (paymentID) {
      const { settlePreorderBalanceFromBkash } = await import(
        "@/lib/payments/preorder-balance-bkash"
      );
      target = {
        paymentID,
        settle: (reading) =>
          settlePreorderBalanceFromBkash({ paymentID, mode: "settle", reading, settings }),
      };
    }
  }
  if (!target) return "unknown_invoice";

  const creds = bkashCredentialsFor(settings);
  const reading = await withBkashToken(creds, (token) =>
    searchBkashTransaction({ creds, token, trxID }),
  );
  const paymentID = target.paymentID;
  if (reading.merchantInvoiceNumber) {
    if (reading.merchantInvoiceNumber !== invoice) return "ignored";
  } else {
    const query = await withBkashToken(creds, (token) =>
      queryBkashPayment({ creds, token, paymentID }),
    );
    if (String(query.trxID || "") !== trxID) return "ignored";
  }
  if (bkashPaymentState(reading) !== "completed") return "ignored";

  await target.settle({
    ...reading,
    trxID,
    paymentID,
    merchantInvoiceNumber: invoice,
  });
  return "settled";
}
