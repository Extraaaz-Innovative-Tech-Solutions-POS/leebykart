import { Types } from "mongoose";
import { Order } from "@/models";
import { getSettings } from "@/models/settings.model";
import { ORDER_STATUS } from "@/config/app.config";
import { ValidationError } from "@/lib/api/errors";
import { assertPaymentMethodSettles } from "@/lib/payments/gateway-currencies";
import { getPreorderBalanceDue } from "@/lib/orders/order-payment-status";
import { PAYMATE_BALANCE_REFERENCE_PREFIX } from "@/lib/payments/preorder-balance-reference";
import { assertBalanceRequestCurrent } from "@/lib/payments/preorder-balance-request";
import {
  balanceFeeUpdate,
  claimPreorderBalance,
  runPreorderBalanceSettledEffects,
} from "@/lib/payments/preorder-balance";
import {
  buildPaymateRefundKey,
  buildPaymateTranId,
  createPaymateCheckoutSession,
  refundPaymatePayment,
  type PaymateCredentials,
  type PaymatePayment,
} from "@/lib/payments/paymate";
import {
  paymateDescription,
  paymateWalletPhone,
} from "@/lib/payments/paymate-session";
import {
  paymateCredentialsFor,
  readPaymatePayment,
  type PaymatePaymentState,
} from "@/lib/payments/paymate-verify";
import {
  paymateModeOf,
  provenPaymatePayment,
  reportPaymateGatewayProblem,
} from "@/lib/payments/paymate-orders";
import { gatewayRef } from "@/lib/payments/gateway-refs";

/**
 * Collecting a pre-order balance through PayMate — the SSLCommerz balance's
 * shape (`preorder-balance-sslcommerz.ts`): a session for exactly the balance,
 * paid on PayMate's page with the shopper there, settled through the same
 * claim and the same settled effects every balance uses.
 *
 * PayMate takes the money before this app hears anything, so a balance paid
 * another way meanwhile, or an order cancelled while the shopper was away, is
 * found AFTER the money moved: that money is refunded and put in front of an
 * admin, as for SSLCommerz. And only PayMate's webhook says which payment a
 * session got, so a verify without one is `pending` until the webhook names
 * it. Customer-present only: PayMate has no off-session charge.
 *
 * The balance's payment is kept on its own field
 * (`preorderBalancePaymateTranId` / `preorderBalancePaymatePaymentId`), never
 * the deposit's `paymatePaymentId`, so a refund sees two legs as two.
 */

type SettingsDocument = Awaited<ReturnType<typeof getSettings>>;

type PaymateBalanceOrder = {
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
  preorderBalancePaymateTranId?: string;
  preorderBalancePaymatePaymentId?: string;
  billingAddress?: Record<string, string> | null;
  shippingAddress?: Record<string, string> | null;
  contactPhone?: string | null;
  items?: Array<{ name?: string }>;
  subOrders?: Array<{
    status?: string;
    items?: Array<{ preorderOutstandingAmount?: number | null }> | null;
  }> | null;
};

function orderCurrency(order: PaymateBalanceOrder, settings: SettingsDocument) {
  return String(order.currency || settings.general?.defaultCurrency || "ETB")
    .trim()
    .toUpperCase();
}

const reference = (tranId: string) => `${PAYMATE_BALANCE_REFERENCE_PREFIX}${tranId}`;

const UNPAID_BALANCE = {
  $or: [{ preorderBalancePaidAt: null }, { preorderBalancePaidAt: { $exists: false } }],
};

type PaymateBalanceSessionResult =
  | { alreadyPaid: true }
  | { alreadyPaid?: false; checkoutUrl: string; tranId: string };

/**
 * Open a PayMate session for exactly the balance still owed.
 *
 * Reached the two ways the card balance route is: by the signed-in shopper the
 * order belongs to, or by a holder of the signed balance link. `returnUrl` is
 * the caller's to build, from its own request and never from the body. The
 * reference is stamped on the order BEFORE the session opens: the webhook can
 * land before the shopper is back. Each request opens a session under a fresh
 * reference; one paid on an older session is still found through the order's
 * `gatewayRefs`, which keep every reference it held.
 */
export async function createPreorderBalancePaymateSession(params: {
  orderId: string;
  /** The signed-in shopper, when there is one. The order must be theirs. */
  customerId?: string;
  /** The caller proved themselves with a balance link instead. */
  viaAccessLink?: boolean;
  returnUrl: string;
  settings?: SettingsDocument;
}): Promise<PaymateBalanceSessionResult> {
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
  ).lean()) as PaymateBalanceOrder | null;
  if (!order) throw new ValidationError("Order not found");

  const balanceDue = getPreorderBalanceDue(order);
  if (balanceDue <= 0) {
    if (order.preorderBalancePaidAt) return { alreadyPaid: true };
    throw new ValidationError("There is no balance due on this order");
  }

  const settings = params.settings || (await getSettings());
  if (!settings.payment?.paymate?.enabled) {
    throw new ValidationError("PayMate is not available right now");
  }
  const creds = paymateCredentialsFor(settings);
  // The order's own currency — the balance is owed in whatever the order was
  // placed in, whatever the store prices in now.
  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("paymate", currency);
  // Not against a request that no longer describes the order.
  assertBalanceRequestCurrent(
    order as Parameters<typeof assertBalanceRequestCurrent>[0],
    balanceDue,
    currency,
  );

  const tranId = buildPaymateTranId("preorder_balance", order._id);
  // Guarded on the balance still being owed, so a card payment that landed
  // meanwhile is not given a second way to be paid.
  const stamped = await Order.updateOne(
    { _id: order._id, status: { $ne: ORDER_STATUS.CANCELLED }, ...UNPAID_BALANCE },
    { $set: { preorderBalancePaymateTranId: tranId } },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  const billing = order.billingAddress || order.shippingAddress || null;
  const session = await createPaymateCheckoutSession({
    creds,
    reference: tranId,
    amount: balanceDue,
    currency,
    returnUrl: params.returnUrl,
    description: paymateDescription(
      (order.items || []).map((item) => item.name),
      "Pre-order balance",
    ),
    phone: paymateWalletPhone(billing?.phone, order.shippingAddress?.phone, order.contactPhone),
  });

  return { checkoutUrl: session.checkoutUrl, tranId };
}

/**
 * The order a balance reference belongs to: the one holding it, or the one
 * that held it before a newer session replaced it — by the `gatewayRefs`
 * entry, which keeps every reference an order held.
 */
async function findBalanceOrder(tranId: string): Promise<PaymateBalanceOrder | null> {
  return (await Order.findOne({
    gatewayRefs: gatewayRef("preorderBalancePaymateTranId", tranId),
  }).lean()) as PaymateBalanceOrder | null;
}

/**
 * Refund a PayMate balance payment this app took and cannot record, and say
 * so — the PayMate twin of `refundUnrecordableBalance`.
 */
async function refundUnrecordablePaymateBalance(params: {
  creds: PaymateCredentials;
  paymentId: string;
  payment: PaymatePayment;
  orderId: string;
  orderNumber: string;
  why: string;
}): Promise<void> {
  const amount = (Number(params.payment.amount_minor) || 0) / 100;
  const currency = String(params.payment.currency || "ETB").toUpperCase();
  let refunded = false;
  if (amount > 0) {
    try {
      await refundPaymatePayment({
        creds: params.creds,
        paymentId: params.paymentId,
        amount,
        reason: "Pre-order balance could not be applied",
        // From the payment's id, so asking twice asks for the same refund.
        idempotencyKey: buildPaymateRefundKey(`balance-unrecordable:${params.paymentId}`),
      });
      refunded = true;
    } catch (err) {
      console.error(
        `Failed to refund an unrecordable PayMate balance (${params.paymentId}):`,
        err,
      );
    }
  }

  const { notifyAdminsPaymentAnomaly } = await import(
    "@/lib/notifications/notifications"
  );
  await notifyAdminsPaymentAnomaly({
    title: refunded
      ? "PayMate pre-order balance refunded automatically"
      : "PayMate pre-order balance paid but NOT recorded",
    message: refunded
      ? `A PayMate balance of ${amount} ${currency} for order #${params.orderNumber} could not be recorded (${params.why}), so it was refunded to the shopper. No action is needed unless the shopper says otherwise.`
      : `A PayMate balance of ${amount} ${currency} for order #${params.orderNumber} was paid but could not be recorded (${params.why}), and the automatic refund did not go through. Refund payment ${params.paymentId} from the PayMate merchant portal.`,
    dedupeKey: `paymate-balance-unrecordable:${params.paymentId}`,
    link: `/admin/orders/${params.orderId}`,
  }).catch((err) =>
    console.error("Failed to raise a PayMate balance anomaly:", err),
  );
}

type SettlePaymateBalanceResult = {
  settled: boolean;
  /** Where the payment stands for this store — see `readPaymatePayment`. */
  state: PaymatePaymentState;
  orderId?: string;
  orderNumber?: string;
  /** Nothing was done because the balance was already recorded. */
  alreadySettled?: boolean;
  reason?: string;
};

/**
 * Read a balance payment from PayMate and record it on its order — the webhook
 * and the shopper's verify both come here. Safe to call twice: the claim
 * decides who records it, and a replay finds its own reference recorded.
 *
 * `paymentId` comes from the webhook, the only thing that names one; a verify
 * passes none and reads the payment the webhook last named for the order's
 * current session — `pending` until there is one. Returns
 * `reason: "not_a_balance_order"` for a reference no order holds.
 */
export async function settlePreorderBalanceFromPaymate(params: {
  tranId: string;
  paymentId?: string;
  settings?: SettingsDocument;
}): Promise<SettlePaymateBalanceResult> {
  const order = await findBalanceOrder(params.tranId);
  if (!order) {
    return { settled: false, state: "pending", reason: "not_a_balance_order" };
  }
  const orderId = String(order._id);
  const orderNumber = order.orderNumber;

  // A replay of a payment already recorded is not an anomaly.
  if (order.preorderBalancePaymentIntentId === reference(params.tranId)) {
    return { settled: false, state: "paid", orderId, orderNumber, alreadySettled: true };
  }

  const current = params.tranId === order.preorderBalancePaymateTranId;
  let paymentId = params.paymentId;
  if (paymentId) {
    if (current && paymentId !== order.preorderBalancePaymatePaymentId) {
      await Order.updateOne(
        { _id: order._id, ...UNPAID_BALANCE },
        { $set: { preorderBalancePaymatePaymentId: paymentId } },
      );
    }
  } else if (current) {
    paymentId = order.preorderBalancePaymatePaymentId;
  }
  if (!paymentId) {
    return { settled: false, state: "pending", orderId, orderNumber };
  }

  const settings = params.settings || (await getSettings());
  const creds = paymateCredentialsFor(settings);
  const reading = await readPaymatePayment({ creds, paymentId, tranId: params.tranId });
  if (reading.problem) {
    await reportPaymateGatewayProblem({
      paymentId,
      tranId: params.tranId,
      problem: reading.problem,
      link: `/admin/orders/${orderId}`,
    });
  }
  if (reading.state !== "paid") {
    return { settled: false, state: reading.state, orderId, orderNumber };
  }
  const payment = reading.payment;

  const currency = orderCurrency(order, settings);
  const owedNow = getPreorderBalanceDue(order);
  let why = "";
  if (owedNow <= 0) {
    why = order.preorderBalancePaidAt
      ? "the balance had already been paid another way"
      : "the order no longer has a balance due";
  } else {
    try {
      provenPaymatePayment({
        payment,
        paymentId,
        tranId: params.tranId,
        currency,
        amount: owedNow,
        mode: paymateModeOf(settings),
      });
    } catch (error) {
      why = error instanceof Error ? error.message : "the payment did not match";
    }
  }
  if (why) {
    await refundUnrecordablePaymateBalance({ creds, paymentId, payment, orderId, orderNumber, why });
    return { settled: false, state: "paid", orderId, orderNumber, reason: "unrecordable" };
  }

  // A pay-later order took nothing at checkout and carries the `pay_later`
  // method the custody rule reads as the vendor holding the cash — the card
  // path's reason. PayMate collected it, so it is the PayMate payment it now
  // is. Deliberately NOT `paymatePaymentId`: that names a DEPOSIT, and the
  // refund path would see this one payment as both legs.
  const custodyUpdate =
    order.paymentMethod === "pay_later" ? { paymentMethod: "paymate", paymentId } : {};
  // PayMate reports no fee, so the order's fee is left as it is.
  const feeUpdate = balanceFeeUpdate(order, undefined);

  const claimed = await claimPreorderBalance({
    orderId: order._id,
    reference: reference(params.tranId),
    now: new Date(),
    amount: owedNow,
    extraSet: {
      ...custodyUpdate,
      ...feeUpdate,
      preorderBalancePaymatePaymentId: paymentId,
    },
  });
  if (!claimed) {
    const after = (await Order.findById(order._id).lean()) as PaymateBalanceOrder | null;
    if (
      after?.preorderBalancePaymentIntentId === reference(params.tranId) &&
      after?.preorderBalancePaidAt
    ) {
      return { settled: false, state: "paid", orderId, orderNumber, alreadySettled: true };
    }
    await refundUnrecordablePaymateBalance({
      creds,
      paymentId,
      payment,
      orderId,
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
    gatewayLabel: "PayMate",
    transactionId: paymentId,
    paymentMetadata: {
      preorderBalancePaymateTranId: params.tranId,
      preorderBalancePaymatePaymentId: paymentId,
    },
  });

  return { settled: true, state: "paid", orderId, orderNumber };
}
