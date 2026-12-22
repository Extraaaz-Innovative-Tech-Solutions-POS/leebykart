import { Types } from "mongoose";
import { Order } from "@/models";
import { getSettings } from "@/models/settings.model";
import { ORDER_STATUS } from "@/config/app.config";
import { ValidationError } from "@/lib/api/errors";
import { assertPaymentMethodSettles } from "@/lib/payments/gateway-currencies";
import { getPreorderBalanceDue } from "@/lib/orders/order-payment-status";
import { BKASH_BALANCE_REFERENCE_PREFIX } from "@/lib/payments/preorder-balance-reference";
import { assertBalanceRequestCurrent } from "@/lib/payments/preorder-balance-request";
import {
  claimPreorderBalance,
  runPreorderBalanceSettledEffects,
} from "@/lib/payments/preorder-balance";
import {
  buildBkashInvoiceNumber,
  createBkashPayment,
  queryBkashPayment,
  refundBkashPayment,
  type BkashCredentials,
  type BkashPayment,
} from "@/lib/payments/bkash";
import { withBkashToken } from "@/lib/payments/bkash-token";
import {
  bkashCredentialsFor,
  executeOrReadBkashPayment,
  provenBkashPayment,
} from "@/lib/payments/bkash-orders";
import { bangladeshMobile } from "@/lib/sms/phone";
import { byGatewayRef } from "@/lib/payments/gateway-refs";

/**
 * Collecting a pre-order balance through bKash.
 *
 * The PayPal balance's shape (`preorder-balance-paypal.ts`), because bKash
 * moves money the same way: only on a call this app makes (Execute), never on
 * the payer's approval. So every check the card path has to make after the
 * money is taken — a balance paid by card meanwhile, an order cancelled while
 * the shopper was away — is made here BEFORE executing, and such a balance is
 * simply never executed. What cannot be ruled out in advance (the balance
 * moving between Execute and the claim) is refunded and put in front of an
 * admin.
 *
 * Customer-present only: bKash without an agreement cannot be charged while
 * the shopper is away, so the saved-card charge leaves these orders to the
 * reminder.
 */

type SettingsDocument = Awaited<ReturnType<typeof getSettings>>;

type BkashBalanceOrder = {
  _id: unknown;
  orderNumber: string;
  customerId?: unknown;
  currency?: string;
  status?: string;
  paymentStatus?: string;
  paymentMethod?: string;
  total?: number;
  preorderOutstandingAmount?: number;
  preorderBalancePaymentIntentId?: string;
  preorderBalancePaidAt?: Date | null;
  preorderBalanceBkashPaymentId?: string;
  preorderBalanceBkashInvoiceNumber?: string;
  billingAddress?: { phone?: string } | null;
  shippingAddress?: { phone?: string } | null;
  contactPhone?: string | null;
  subOrders?: Array<{
    status?: string;
    items?: Array<{ preorderOutstandingAmount?: number | null }> | null;
  }> | null;
};

function orderCurrency(order: BkashBalanceOrder, settings: SettingsDocument) {
  return String(order.currency || settings.general?.defaultCurrency || "BDT")
    .trim()
    .toUpperCase();
}

const reference = (trxID: string) => `${BKASH_BALANCE_REFERENCE_PREFIX}${trxID}`;

type BkashBalancePaymentResult =
  | { alreadyPaid: true }
  | { alreadyPaid?: false; bkashURL: string; paymentID: string };

/**
 * Open a bKash payment for exactly the balance still owed.
 *
 * Reached the two ways the card balance route is: by the signed-in shopper the
 * order belongs to, or by a holder of the signed balance link. The callback is
 * the caller's to build, from its own request and never from the body.
 */
export async function createPreorderBalanceBkashPayment(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
  callbackUrl: string;
  settings?: SettingsDocument;
}): Promise<BkashBalancePaymentResult> {
  if (!Types.ObjectId.isValid(params.orderId)) {
    throw new ValidationError("Order not found");
  }
  if (!params.viaAccessLink && !params.customerId) {
    throw new ValidationError("Order not found");
  }
  const order = (await Order.findOne(
    params.viaAccessLink
      ? { _id: params.orderId }
      : { _id: params.orderId, customerId: params.customerId },
  ).lean()) as BkashBalanceOrder | null;
  if (!order) throw new ValidationError("Order not found");

  const balanceDue = getPreorderBalanceDue(order);
  if (balanceDue <= 0) {
    if (order.preorderBalancePaidAt) return { alreadyPaid: true };
    throw new ValidationError("There is no balance due on this order");
  }

  const settings = params.settings || (await getSettings());
  if (!settings.payment?.bkash?.enabled) {
    throw new ValidationError("bKash is not available right now");
  }
  const creds = bkashCredentialsFor(settings);
  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("bkash", currency);
  assertBalanceRequestCurrent(
    order as Parameters<typeof assertBalanceRequestCurrent>[0],
    balanceDue,
    currency,
  );

  const invoice = buildBkashInvoiceNumber("preorder_balance", order._id);
  const phone =
    order.billingAddress?.phone || order.shippingAddress?.phone || order.contactPhone || "";
  const payment = await withBkashToken(creds, (token) =>
    createBkashPayment({
      creds,
      token,
      amount: balanceDue,
      payerReference: bangladeshMobile(phone)?.local ?? invoice,
      merchantInvoiceNumber: invoice,
      callbackUrl: params.callbackUrl,
    }),
  );

  // Recorded so the return and the webhook can find this order. Guarded on
  // the balance still being owed, so a card payment that landed meanwhile is
  // not given a second way to be paid.
  const stamped = await Order.updateOne(
    {
      _id: order._id,
      status: { $ne: ORDER_STATUS.CANCELLED },
      $or: [
        { preorderBalancePaidAt: null },
        { preorderBalancePaidAt: { $exists: false } },
      ],
    },
    {
      $set: {
        preorderBalanceBkashPaymentId: payment.paymentID,
        preorderBalanceBkashInvoiceNumber: invoice,
      },
    },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  return { bkashURL: payment.bkashURL, paymentID: payment.paymentID };
}

/** Refund a bKash balance this app took and cannot record, and say so. */
async function refundUnrecordableBkashBalance(params: {
  creds: BkashCredentials;
  paymentID: string;
  payment: BkashPayment;
  orderNumber: string;
  why: string;
}): Promise<void> {
  const trxID = String(params.payment.trxID || "");
  const amount = Number(params.payment.amount);
  let refunded = false;
  if (trxID && amount > 0) {
    try {
      await withBkashToken(params.creds, (token) =>
        refundBkashPayment({
          creds: params.creds,
          token,
          paymentId: params.paymentID,
          trxId: trxID,
          amount,
          sku: "preorder-balance",
          reason: "Pre-order balance could not be applied",
        }),
      );
      refunded = true;
    } catch (err) {
      console.error(`Failed to refund an unrecordable bKash balance (${trxID}):`, err);
    }
  }

  const { notifyAdminsPaymentAnomaly } = await import(
    "@/lib/notifications/notifications"
  );
  await notifyAdminsPaymentAnomaly({
    title: refunded
      ? "bKash pre-order balance refunded automatically"
      : "bKash pre-order balance paid but NOT recorded",
    message: refunded
      ? `A bKash balance of ${amount} BDT for order #${params.orderNumber} could not be recorded (${params.why}), so it was refunded to the shopper. No action is needed unless the shopper says otherwise.`
      : `A bKash balance of ${amount} BDT for order #${params.orderNumber} was paid but could not be recorded (${params.why}), and the automatic refund did not go through. Refund transaction ${trxID || "(unknown)"} from the bKash merchant portal.`,
    dedupeKey: `bkash-balance-unrecordable:${trxID || params.paymentID}`,
  }).catch((err) => console.error("Failed to raise a bKash balance anomaly:", err));
}

type SettleBkashBalanceResult = {
  settled: boolean;
  /** Where bKash says the payment stands. */
  state: "completed" | "pending" | "failed";
  orderId?: string;
  orderNumber?: string;
  alreadySettled?: boolean;
  reason?: string;
};

/**
 * Execute (or, from the webhook, only read) a balance payment and record it.
 *
 * Safe to call twice — a reload, the webhook — because a balance no longer
 * owed is never executed, the Execute itself is at most once, and the claim
 * decides who records it. Returns `reason: "not_a_balance_order"` for a
 * payment no balance request opened.
 */
export async function settlePreorderBalanceFromBkash(params: {
  paymentID: string;
  mode: "execute" | "settle";
  reading?: BkashPayment;
  settings?: SettingsDocument;
}): Promise<SettleBkashBalanceResult> {
  const order = (await Order.findOne(
    byGatewayRef("preorderBalanceBkashPaymentId", params.paymentID),
  ).lean()) as BkashBalanceOrder | null;
  if (!order) return { settled: false, state: "pending", reason: "not_a_balance_order" };

  const orderId = String(order._id);
  const orderNumber = order.orderNumber;
  const settings = params.settings || (await getSettings());
  const creds = bkashCredentialsFor(settings);
  const currency = orderCurrency(order, settings);
  const invoice = order.preorderBalanceBkashInvoiceNumber || undefined;

  // Before any money moves: a balance no longer owed is not executed at all.
  const balanceDue = getPreorderBalanceDue(order);
  const executable = params.mode === "execute" && balanceDue > 0;
  const payment = executable
    ? await executeOrReadBkashPayment({
        creds,
        paymentID: params.paymentID,
        expected: { invoice, amount: balanceDue },
      })
    : (params.reading ??
      (await withBkashToken(creds, (token) =>
        queryBkashPayment({ creds, token, paymentID: params.paymentID }),
      )));

  const status = String(payment.transactionStatus || "").toLowerCase();
  if (status !== "completed") {
    return {
      settled: false,
      state: /cancel|fail|expire|declin/.test(status) ? "failed" : "pending",
      orderId,
      orderNumber,
      ...(balanceDue <= 0
        ? {
            alreadySettled: Boolean(order.preorderBalancePaidAt),
            reason: order.preorderBalancePaidAt ? "already_paid" : "no_balance_due",
          }
        : {}),
    };
  }
  const trxID = String(payment.trxID || "");
  // A replay of a payment already recorded is not an anomaly.
  if (trxID && order.preorderBalancePaymentIntentId === reference(trxID)) {
    return { settled: false, state: "completed", orderId, orderNumber, alreadySettled: true };
  }

  // Re-read after executing: the balance can move while the shopper is away.
  const current = (await Order.findById(order._id).lean()) as BkashBalanceOrder | null;
  const owedNow = current ? getPreorderBalanceDue(current) : 0;
  let proven: { trxID: string } | null = null;
  let why = "";
  if (!current || owedNow <= 0) {
    why = "the order no longer has a balance due";
  } else {
    try {
      proven = provenBkashPayment({
        payment,
        paymentID: params.paymentID,
        invoice,
        currency,
        amount: owedNow,
      });
    } catch (error) {
      why = error instanceof Error ? error.message : "the payment did not match";
    }
  }
  if (!proven || !current) {
    await refundUnrecordableBkashBalance({
      creds,
      paymentID: params.paymentID,
      payment,
      orderNumber,
      why,
    });
    return { settled: false, state: "completed", orderId, orderNumber, reason: "unrecordable" };
  }

  // A pay-later order took nothing at checkout and carries `pay_later`, which
  // the custody rule reads as the vendor holding the cash — the card path's
  // reason. bKash collected it, so it is the bKash payment it now is.
  // Deliberately NOT `bkashPaymentId`/`bkashTrxId`: those name a DEPOSIT, and
  // the refund path would see this one payment as both legs.
  const custodyUpdate =
    current.paymentMethod === "pay_later"
      ? { paymentMethod: "bkash", paymentId: proven.trxID }
      : {};

  const claimed = await claimPreorderBalance({
    orderId: current._id,
    reference: reference(proven.trxID),
    now: new Date(),
    amount: owedNow,
    // bKash reports no fee, so none is recorded (Pesapal's rule).
    extraSet: custodyUpdate,
  });
  if (!claimed) {
    const after = (await Order.findById(order._id).lean()) as BkashBalanceOrder | null;
    if (
      after?.preorderBalancePaymentIntentId === reference(proven.trxID) &&
      after?.preorderBalancePaidAt
    ) {
      return { settled: false, state: "completed", orderId, orderNumber, alreadySettled: true };
    }
    await refundUnrecordableBkashBalance({
      creds,
      paymentID: params.paymentID,
      payment,
      orderNumber,
      why: "the order changed before the balance could be recorded",
    });
    return { settled: false, state: "completed", orderId, orderNumber, reason: "claim_lost" };
  }

  await runPreorderBalanceSettledEffects({
    claimed,
    settings,
    currency,
    balanceDue: owedNow,
    gatewayLabel: "bKash",
    transactionId: proven.trxID,
    paymentMetadata: {
      preorderBalanceBkashPaymentId: params.paymentID,
      preorderBalanceBkashTrxId: proven.trxID,
    },
  });
  return { settled: true, state: "completed", orderId, orderNumber };
}
