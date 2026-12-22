import { Types } from "mongoose";
import { Order } from "@/models";
import { getSettings } from "@/models/settings.model";
import { ORDER_STATUS } from "@/config/app.config";
import { ValidationError } from "@/lib/api/errors";
import { appBaseUrl } from "@/lib/app-url";
import { sslcommerzFee } from "@/lib/payments/gateway-fee";
import { assertPaymentMethodSettles } from "@/lib/payments/gateway-currencies";
import { getPreorderBalanceDue } from "@/lib/orders/order-payment-status";
import { orderContactEmail } from "@/lib/orders/order-contact-email";
import { SSLCOMMERZ_BALANCE_REFERENCE_PREFIX } from "@/lib/payments/preorder-balance-reference";
import { assertBalanceRequestCurrent } from "@/lib/payments/preorder-balance-request";
import {
  balanceFeeUpdate,
  claimPreorderBalance,
  runPreorderBalanceSettledEffects,
} from "@/lib/payments/preorder-balance";
import {
  buildSslcommerzRefundTransId,
  buildSslcommerzTranId,
  createSslcommerzSession,
  refundSslcommerzPayment,
  type SslcommerzCredentials,
  type SslcommerzTransaction,
} from "@/lib/payments/sslcommerz";
import {
  assertSslcommerzAmount,
  sslcommerzAddress,
  sslcommerzPhone,
  sslcommerzProductName,
  type SslcommerzReturnUrls,
} from "@/lib/payments/sslcommerz-session";
import {
  readSslcommerzPayment,
  sslcommerzCredentialsFor,
  type SslcommerzPaymentState,
} from "@/lib/payments/sslcommerz-verify";
import {
  provenSslcommerzPayment,
  reportSslcommerzRisk,
} from "@/lib/payments/sslcommerz-orders";
import { byGatewayRef } from "@/lib/payments/gateway-refs";

/**
 * Collecting a pre-order balance through SSLCommerz.
 *
 * The PayPal balance's shape (`preorder-balance-paypal.ts`): the shopper asks
 * to pay, a session is opened for exactly the balance, and the payment settles
 * through the same claim and the same settled effects every balance uses.
 *
 * **SSLCommerz takes the money on its own page**, before this app hears
 * anything — the one difference from PayPal, which moves money only on the
 * capture this app makes. So nothing can be ruled out in advance: a balance
 * paid by card meanwhile, or an order cancelled while the shopper was away, is
 * found AFTER the money moved, and that money is refunded and put in front of
 * an admin, as `refundUnrecordableBalance` does for a card.
 *
 * Customer-present only: SSLCommerz has no off-session charge, so the
 * saved-card charge leaves these orders to the reminder.
 */

type SettingsDocument = Awaited<ReturnType<typeof getSettings>>;

type SslcommerzBalanceOrder = {
  _id: unknown;
  orderNumber: string;
  customerId?: unknown;
  guestEmail?: string;
  currency?: string;
  status?: string;
  paymentStatus?: string;
  paymentMethod?: string;
  paymentFee?: number;
  paymentFeeCurrency?: string;
  paymentFeeRate?: number;
  total?: number;
  preorderOutstandingAmount?: number;
  preorderBalancePaymentIntentId?: string;
  preorderBalancePaidAt?: Date | null;
  preorderBalanceSslcommerzTranId?: string;
  billingAddress?: Record<string, string> | null;
  shippingAddress?: Record<string, string> | null;
  contactPhone?: string | null;
  items?: Array<{ name?: string; quantity?: number }>;
  subOrders?: Array<{
    status?: string;
    items?: Array<{ preorderOutstandingAmount?: number | null }> | null;
  }> | null;
};

function orderCurrency(order: SslcommerzBalanceOrder, settings: SettingsDocument) {
  return String(order.currency || settings.general?.defaultCurrency || "BDT")
    .trim()
    .toUpperCase();
}

const reference = (tranId: string) =>
  `${SSLCOMMERZ_BALANCE_REFERENCE_PREFIX}${tranId}`;

type SslcommerzBalanceSessionResult =
  | { alreadyPaid: true }
  | { alreadyPaid?: false; gatewayPageUrl: string; tranId: string };

/**
 * Open an SSLCommerz session for exactly the balance still owed.
 *
 * Reached the two ways the card balance route is: by the signed-in shopper the
 * order belongs to, or by a holder of the signed balance link. The return URLs
 * are the caller's to build, from its own request and never from the body.
 * The `tran_id` is stamped on the order BEFORE the session opens: the IPN can
 * land before the shopper is back.
 */
export async function createPreorderBalanceSslcommerzSession(params: {
  orderId: string;
  /** The signed-in shopper, when there is one. The order must be theirs. */
  customerId?: string;
  /** The caller proved themselves with a balance link instead. */
  viaAccessLink?: boolean;
  returnUrls: SslcommerzReturnUrls;
  settings?: SettingsDocument;
}): Promise<SslcommerzBalanceSessionResult> {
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
  ).lean()) as SslcommerzBalanceOrder | null;
  if (!order) throw new ValidationError("Order not found");

  const balanceDue = getPreorderBalanceDue(order);
  if (balanceDue <= 0) {
    if (order.preorderBalancePaidAt) return { alreadyPaid: true };
    throw new ValidationError("There is no balance due on this order");
  }

  const settings = params.settings || (await getSettings());
  if (!settings.payment?.sslcommerz?.enabled) {
    throw new ValidationError("SSLCommerz is not available right now");
  }
  const creds = sslcommerzCredentialsFor(settings);
  // The order's own currency — the balance is owed in whatever the order was
  // placed in, whatever the store prices in now.
  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("sslcommerz", currency);
  assertSslcommerzAmount(balanceDue);
  // Not against a request that no longer describes the order.
  assertBalanceRequestCurrent(
    order as Parameters<typeof assertBalanceRequestCurrent>[0],
    balanceDue,
    currency,
  );

  const email = await orderContactEmail(order);
  if (!email) {
    throw new ValidationError("SSLCommerz needs an email address for this order");
  }
  const billing = order.billingAddress || order.shippingAddress || null;
  const phone = sslcommerzPhone(
    billing?.phone,
    order.shippingAddress?.phone,
    order.contactPhone,
  );

  const tranId = buildSslcommerzTranId("preorder_balance", order._id);
  // Guarded on the balance still being owed, so a card payment that landed
  // meanwhile is not given a second way to be paid. A newer session replaces
  // an abandoned one; one paid on an older session is still found by the
  // order id its validation carries (`value_a`).
  const stamped = await Order.updateOne(
    {
      _id: order._id,
      status: { $ne: ORDER_STATUS.CANCELLED },
      $or: [
        { preorderBalancePaidAt: null },
        { preorderBalancePaidAt: { $exists: false } },
      ],
    },
    { $set: { preorderBalanceSslcommerzTranId: tranId } },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  const items = order.items || [];
  const session = await createSslcommerzSession({
    creds,
    tranId,
    amount: balanceDue,
    currency,
    successUrl: params.returnUrls.success,
    failUrl: params.returnUrls.fail,
    cancelUrl: params.returnUrls.cancel,
    ipnUrl: `${appBaseUrl()}/api/payments/sslcommerz/ipn`,
    productName: sslcommerzProductName(
      items.map((item) => item.name),
      "Pre-order balance",
    ),
    productCategory: "General",
    productProfile: "physical-goods",
    numOfItem: items.reduce(
      (sum, item) => sum + Math.max(1, Number(item.quantity) || 1),
      0,
    ),
    customer: { ...sslcommerzAddress(billing), email, phone },
    shipping: sslcommerzAddress(order.shippingAddress || billing),
    valueA: String(order._id),
  });

  return { gatewayPageUrl: session.gatewayPageUrl, tranId };
}

/**
 * The order a balance `tran_id` belongs to: the one it is stamped on, or —
 * for a session a later one replaced — the order its validation names, when
 * the `tran_id` carries that order's id.
 */
async function findBalanceOrder(
  tranId: string,
  valueA: string | undefined,
): Promise<SslcommerzBalanceOrder | null> {
  const stamped = (await Order.findOne(
    byGatewayRef("preorderBalanceSslcommerzTranId", tranId),
  ).lean()) as SslcommerzBalanceOrder | null;
  if (stamped) return stamped;
  const orderId = String(valueA || "");
  if (!Types.ObjectId.isValid(orderId)) return null;
  if (tranId.split("-")[1] !== orderId.slice(-16)) return null;
  return (await Order.findById(orderId).lean()) as SslcommerzBalanceOrder | null;
}

/**
 * Refund an SSLCommerz balance payment this app took and cannot record, and
 * say so — the SSLCommerz twin of `refundUnrecordableBalance`.
 */
async function refundUnrecordableSslcommerzBalance(params: {
  creds: SslcommerzCredentials;
  transaction: SslcommerzTransaction;
  orderNumber: string;
  why: string;
}): Promise<void> {
  const bankTranId = String(params.transaction.bank_tran_id || "");
  const amount = Number(
    params.transaction.currency_amount ?? params.transaction.amount,
  );
  const currency = String(
    params.transaction.currency_type || params.transaction.currency || "BDT",
  ).toUpperCase();
  let refunded = false;
  if (bankTranId && amount > 0) {
    try {
      await refundSslcommerzPayment({
        creds: params.creds,
        bankTranId,
        // From the bank's id, so asking twice asks for the same refund.
        refundTransId: buildSslcommerzRefundTransId(`balance-unrecordable:${bankTranId}`),
        amount,
        remarks: "Pre-order balance could not be applied",
      });
      refunded = true;
    } catch (err) {
      console.error(
        `Failed to refund an unrecordable SSLCommerz balance (${bankTranId}):`,
        err,
      );
    }
  }

  const { notifyAdminsPaymentAnomaly } = await import(
    "@/lib/notifications/notifications"
  );
  await notifyAdminsPaymentAnomaly({
    title: refunded
      ? "SSLCommerz pre-order balance refunded automatically"
      : "SSLCommerz pre-order balance paid but NOT recorded",
    message: refunded
      ? `An SSLCommerz balance of ${amount} ${currency} for order #${params.orderNumber} could not be recorded (${params.why}), so it was refunded to the shopper. No action is needed unless the shopper says otherwise.`
      : `An SSLCommerz balance of ${amount} ${currency} for order #${params.orderNumber} was paid but could not be recorded (${params.why}), and the automatic refund did not go through. Refund bank transaction ${bankTranId || "(unknown)"} from the SSLCommerz merchant panel.`,
    dedupeKey: `sslcommerz-balance-unrecordable:${bankTranId || params.transaction.tran_id}`,
  }).catch((err) =>
    console.error("Failed to raise an SSLCommerz balance anomaly:", err),
  );
}

type SettleSslcommerzBalanceResult = {
  settled: boolean;
  /** SSLCommerz's word for where the payment stands. */
  state: SslcommerzPaymentState;
  orderId?: string;
  orderNumber?: string;
  /** Nothing was done because the balance was already recorded. */
  alreadySettled?: boolean;
  reason?: string;
};

/**
 * Read a balance payment from SSLCommerz and record it on its order — the IPN
 * and the shopper's return both come here. Safe to call twice: the claim
 * decides who records it, and a replay finds its own reference recorded.
 * Returns `reason: "not_a_balance_order"` for a `tran_id` no order holds.
 */
export async function settlePreorderBalanceFromSslcommerz(params: {
  tranId: string;
  valId?: string;
  settings?: SettingsDocument;
}): Promise<SettleSslcommerzBalanceResult> {
  const settings = params.settings || (await getSettings());
  const creds = sslcommerzCredentialsFor(settings);
  const reading = await readSslcommerzPayment({
    creds,
    tranId: params.tranId,
    valId: params.valId,
  });
  const order = await findBalanceOrder(
    params.tranId,
    reading.transaction?.value_a,
  );
  if (!order) {
    return { settled: false, state: reading.state, reason: "not_a_balance_order" };
  }
  const orderId = String(order._id);
  const orderNumber = order.orderNumber;
  if (reading.state !== "paid" || !reading.transaction) {
    return { settled: false, state: reading.state, orderId, orderNumber };
  }
  const transaction = reading.transaction;

  // A replay of a payment already recorded is not an anomaly.
  if (order.preorderBalancePaymentIntentId === reference(params.tranId)) {
    return { settled: false, state: "paid", orderId, orderNumber, alreadySettled: true };
  }

  const currency = orderCurrency(order, settings);
  const owedNow = getPreorderBalanceDue(order);
  let proven: ReturnType<typeof provenSslcommerzPayment> | null = null;
  let why = "";
  if (owedNow <= 0) {
    why = order.preorderBalancePaidAt
      ? "the balance had already been paid another way"
      : "the order no longer has a balance due";
  } else {
    try {
      proven = provenSslcommerzPayment({
        transaction,
        tranId: params.tranId,
        currency,
        amount: owedNow,
      });
    } catch (error) {
      why = error instanceof Error ? error.message : "the payment did not match";
    }
  }
  if (!proven) {
    await refundUnrecordableSslcommerzBalance({ creds, transaction, orderNumber, why });
    return { settled: false, state: "paid", orderId, orderNumber, reason: "unrecordable" };
  }

  // A pay-later order took nothing at checkout and carries the `pay_later`
  // method the custody rule reads as the vendor holding the cash — the card
  // path's reason. SSLCommerz collected it, so it is the SSLCommerz payment it
  // now is. Deliberately NOT `sslcommerzBankTranId`: that names a DEPOSIT, and
  // the refund path would see this one payment as both legs.
  const custodyUpdate =
    order.paymentMethod === "pay_later"
      ? { paymentMethod: "sslcommerz", paymentId: proven.bankTranId }
      : {};
  const feeUpdate = balanceFeeUpdate(order, sslcommerzFee(transaction));

  const claimed = await claimPreorderBalance({
    orderId: order._id,
    reference: reference(params.tranId),
    now: new Date(),
    amount: owedNow,
    extraSet: {
      ...custodyUpdate,
      ...feeUpdate,
      preorderBalanceSslcommerzBankTranId: proven.bankTranId,
    },
  });
  if (!claimed) {
    const after = (await Order.findById(order._id).lean()) as SslcommerzBalanceOrder | null;
    if (
      after?.preorderBalancePaymentIntentId === reference(params.tranId) &&
      after?.preorderBalancePaidAt
    ) {
      return { settled: false, state: "paid", orderId, orderNumber, alreadySettled: true };
    }
    await refundUnrecordableSslcommerzBalance({
      creds,
      transaction,
      orderNumber,
      why: "the order changed before the balance could be recorded",
    });
    return { settled: false, state: "paid", orderId, orderNumber, reason: "claim_lost" };
  }

  await runPreorderBalanceSettledEffects({
    claimed,
    settings,
    currency,
    balanceDue: owedNow,
    gatewayLabel: "SSLCommerz",
    transactionId: proven.bankTranId,
    paymentMetadata: {
      preorderBalanceSslcommerzTranId: params.tranId,
      preorderBalanceSslcommerzBankTranId: proven.bankTranId,
    },
  });
  await reportSslcommerzRisk({ orderId, orderNumber }, transaction);

  return { settled: true, state: "paid", orderId, orderNumber };
}
