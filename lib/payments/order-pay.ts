import { createHash } from "node:crypto";
import { Types } from "mongoose";
import type Stripe from "stripe";
import { Order } from "@/models";
import { getSettings } from "@/models/settings.model";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import { ValidationError } from "@/lib/api/errors";
import {
  resolvePayPalCredentials,
  resolvePaystackCredentials,
  resolvePesapalCredentials,
  resolveRazorpayCredentials,
  resolveStripeCredentials,
} from "@/lib/settings/credentials";
import {
  fetchStripePaymentFee,
  fromStripeAmount,
  getStripeForSecretKey,
  isStripeSecretKeyConfigured,
  toStripeAmount,
} from "@/lib/payments/stripe";
import { gatewayFeeUpdate } from "@/lib/payments/gateway-fee";
import { assertPaymentMethodSettles } from "@/lib/payments/gateway-currencies";
import {
  amountDueNow,
  type SettingsDocument,
} from "@/lib/payments/finalize-order";
import {
  assertCodBalanceUnbooked,
  codBalanceDue,
  finalizePayLinkPayment,
  isCodBalancePayable,
} from "@/lib/payments/cod-balance";
import { orderContactEmail } from "@/lib/orders/order-contact-email";
import type { SslcommerzReturnUrls } from "@/lib/payments/sslcommerz-session";
import type { BkashPayment } from "@/lib/payments/bkash";
import type { RazorpayPayment } from "@/lib/payments/razorpay";
import {
  getPesapalCredentials,
  getPesapalTransactionState,
  getPesapalTransactionStatus,
  normalizePesapalCountryCode,
  submitPesapalOrder,
} from "@/lib/payments/pesapal";
import { byGatewayRef, gatewayRef } from "@/lib/payments/gateway-refs";
import { ASYNC_PUSH_PAYMENT_METHODS } from "@/lib/orders/pending-payment-lock";

/**
 * Paying for an order whose payment never arrived — Shopify's "Pay now".
 *
 * A payment that fails after the order exists (a mobile-money push nobody
 * approved, a bank transfer that never came, a redirect the shopper left) does
 * not delete the order: the order number, the items, the address and the
 * prices are all settled, and the only thing missing is the money. Shopify's
 * answer is a link in the failure email that collects exactly that, against
 * the same order. Ours is this module.
 *
 * What it deliberately is NOT:
 *
 *  - not a second checkout — no cart is rebuilt, no prices are re-read, no new
 *    order number is minted, so a shopper who paid through this link has the
 *    order they were promised rather than a lookalike at today's prices;
 *  - not a way to pay a pre-order balance, which is its own flow with its own
 *    link (`preorder-balance.ts`) because it collects PART of an order that is
 *    already partly paid. This one collects an order's first and only payment;
 *  - not a login. The signed link authorises paying this one order and nothing
 *    else, and it runs out after a week (`createOrderPayToken`).
 *
 * The money path itself is the ordinary one: `finalizeCapturedOrder` settles
 * the order exactly as it would if the original gateway had come good, so
 * stock, ledger, emails, vendor payouts and audit are the same events in the
 * same order. The only difference recorded is the method that finally paid.
 */

/** Stripe metadata kind, so the webhook routes these away from checkout. */
export const ORDER_PAY_CHECKOUT_KIND = "order_pay";

/**
 * The payment states a pay link can act on.
 *
 * `expired` is included on purpose: the sweep writes it when a gateway has
 * confirmed nothing arrived, and a shopper who then wants to pay is welcome to
 * — the goods were only ever released, not sold to somebody else. Anything
 * already paid, partly paid or refunded is out, and so is a cancelled order:
 * taking money for one would be collecting for goods nobody will send.
 */
const PAYABLE_PAYMENT_STATUSES: string[] = [
  PAYMENT_STATUS.PENDING,
  PAYMENT_STATUS.EXPIRED,
];

/**
 * The methods a pay link is offered for.
 *
 * Cash on delivery and pay-later are `pending` by design — the shopper has not
 * failed to pay, they have agreed to pay later — so a link asking them for
 * money now would be a store chasing its own terms. A POS sale is settled at
 * the counter. Everything else is a payment that was meant to arrive and did
 * not, which is exactly what this is for, including a bank transfer that never
 * turned up.
 */
const UNPAYABLE_METHODS = new Set(["cod", "cash_on_delivery", "pay_later"]);

export type PayableOrder = {
  _id: unknown;
  orderNumber?: string;
  status?: string;
  paymentStatus?: string;
  paymentMethod?: string;
  channel?: string;
  currency?: string;
  total?: number;
  preorderOutstandingAmount?: number;
  /** The store credit that pays the rest — see `amountDueNow`. */
  storeCredit?: { applied?: number | null; state?: string | null } | null;
  customerId?: unknown;
  guestEmail?: string;
  customerEmail?: string;
  /** A cash-on-delivery advance, whose rest a link can take before it ships (lib/payments/cod-balance.ts). */
  codAdvance?: { amount?: number | null; paidAt?: Date | string | null; gateway?: string | null } | null;
  codBalanceAmount?: number | null;
  codBalancePayment?: { paidAt?: Date | string | null } | null;
  subOrders?: Array<{ status?: string | null } | null> | null;
};

/**
 * The mobile-money gateway a cash-on-delivery order written before its advance
 * waits on (`orderFirstPaymentFields`), or "" for any other order. Such an
 * order's advance is paid on the payer's phone alone: a pay link offers the
 * prompt again, and nothing else — any other gateway would settle the order
 * as its own and lose the cash-on-delivery rest.
 */
export function pushAdvanceGatewayOf(order: PayableOrder): string {
  if (String(order.paymentMethod || "").toLowerCase() !== "cod") return "";
  const advance = order.codAdvance;
  if (!(Number(advance?.amount) > 0) || advance?.paidAt) return "";
  const gateway = String(advance?.gateway || "").toLowerCase();
  return (ASYNC_PUSH_PAYMENT_METHODS as readonly string[]).includes(gateway) ? gateway : "";
}

/** Refused for an order whose advance only its phone prompt may pay. */
function assertNotPushAdvance(order: PayableOrder): void {
  if (pushAdvanceGatewayOf(order)) {
    throw new ValidationError(
      "This order's advance is paid by mobile money: approve the prompt on your phone, or send the prompt again.",
    );
  }
}

/** What this order still needs before it can be fulfilled. */
export function getOrderPayAmountDue(order: PayableOrder): number {
  if (!isOrderPayable(order)) return 0;
  return payLinkDue(order);
}

/** What a link collects: an advance order's rest, or everything the order still owes. */
function payLinkDue(order: PayableOrder): number {
  return isCodBalancePayable(order) ? codBalanceDue(order) : amountDueNow(order);
}

/** The payment states a link's reference may be stamped over. */
function stampableStatuses(order: PayableOrder): string[] {
  return isCodBalancePayable(order)
    ? [PAYMENT_STATUS.PARTIALLY_PAID]
    : PAYABLE_PAYMENT_STATUSES;
}

/** Whether a pay link may collect anything for this order at all. */
export function isOrderPayable(order: PayableOrder): boolean {
  if (String(order.status || "") === ORDER_STATUS.CANCELLED) return false;
  // Cash on delivery sold with an advance: the rest, online, before it ships.
  if (String(order.channel || "") !== "pos" && isCodBalancePayable(order)) return true;
  // Or the advance itself, still owed on a mobile-money prompt: only that
  // prompt, sent again, pays it (`pushAdvanceGatewayOf`).
  if (
    String(order.channel || "") !== "pos" &&
    pushAdvanceGatewayOf(order) &&
    PAYABLE_PAYMENT_STATUSES.includes(String(order.paymentStatus || ""))
  ) {
    return true;
  }
  if (!PAYABLE_PAYMENT_STATUSES.includes(String(order.paymentStatus || ""))) {
    return false;
  }
  if (String(order.channel || "") === "pos") return false;
  return !UNPAYABLE_METHODS.has(String(order.paymentMethod || "").toLowerCase());
}

/**
 * The order behind a pay link or an account session.
 *
 * Two ways in and exactly two, as on the balance routes: the caller is signed
 * in and the order is theirs, or they hold a link signed for this order. The
 * second is what makes this work for a guest at all — their order names a cart
 * rather than a user, so no session can ever speak for it.
 */
async function loadPayableOrder(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
}): Promise<PayableOrder> {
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
  )
    .select(
      "orderNumber status paymentStatus paymentMethod channel currency total preorderOutstandingAmount storeCredit customerId guestEmail customerEmail codAdvance codBalanceAmount codBalancePayment subOrders.status coupon",
    )
    .lean()) as PayableOrder | null;
  if (!order) throw new ValidationError("Order not found");
  if (isOrderPayable(order) && (order as unknown as { coupon?: { couponId?: unknown } }).coupon?.couponId) {
    await (await import("@/lib/catalog/coupon-usage")).reserveOrderCoupon(params.orderId);
  }
  return order;
}

function stripeClientFor(settings: SettingsDocument) {
  const stripeSettings = settings.payment?.stripe;
  if (!stripeSettings?.enabled) {
    throw new ValidationError("Card payments are not available right now");
  }
  const secretKey = resolveStripeCredentials(stripeSettings).secretKey;
  if (!isStripeSecretKeyConfigured(secretKey)) {
    throw new ValidationError("Card payments are not configured");
  }
  return getStripeForSecretKey(secretKey);
}

function orderCurrency(order: PayableOrder, settings: SettingsDocument) {
  return String(order.currency || settings.general?.defaultCurrency || "USD")
    .trim()
    .toUpperCase();
}

type OrderPayIntentResult =
  | { alreadyPaid: true }
  | {
      alreadyPaid?: false;
      clientSecret: string;
      paymentIntentId: string;
      amount: number;
      currency: string;
    };

/**
 * A card payment for everything this order still owes.
 *
 * One intent per order, held by Stripe's own idempotency key rather than a
 * column on the order: the amount cannot change while the order is unpaid, so
 * every click and every reload asks for the same intent back. A card that was
 * refused leaves it in `requires_payment_method`, which is precisely the state
 * a second card can be tried against — the shopper is not handed a fresh
 * intent each time, and there is never more than one chargeable intent for
 * one order.
 */
export async function createOrderPayIntent(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
  customerEmail?: string;
  settings?: SettingsDocument;
  /**
   * The signed-in shopper's Stripe Customer (the shopper app's Pay now), so
   * the sheet can use and save their cards. A pay link leaves it out.
   */
  stripeCustomerId?: string;
}): Promise<OrderPayIntentResult> {
  const order = await loadPayableOrder(params);
  assertNotPushAdvance(order);
  await assertCodBalanceUnbooked(order);
  if (!isOrderPayable(order)) {
    // Paid while the page was open, or cancelled under it. Either way there is
    // nothing to collect, and asking for money would be the wrong answer to
    // both.
    return { alreadyPaid: true };
  }

  const settings = params.settings || (await getSettings());
  const stripe = stripeClientFor(settings);
  const currency = orderCurrency(order, settings);
  const due = getOrderPayAmountDue(order);
  const amount = toStripeAmount(due, currency);
  if (!(amount > 0)) return { alreadyPaid: true };
  // The order's own currency, not the store's: it was frozen when the order
  // was placed, and a store that has since changed currency still owes it.
  assertPaymentMethodSettles("card", currency);
  if ((order as unknown as { coupon?: { couponId?: unknown } }).coupon?.couponId) await (await import("@/lib/catalog/coupon-usage")).bindOrderCoupon(String(order._id));

  // The receipt goes to the address the order was placed under, whoever opens
  // the link. It used to come from the session, so one link opened signed out
  // and then signed in sent Stripe two different requests under one
  // idempotency key; Stripe refused the second, the shopper saw its raw error
  // (key and all), and the link could not take a card for a day. The session's
  // address is only the fallback for an order that recorded none.
  const receiptEmail =
    (await orderContactEmail(order)) || params.customerEmail || undefined;

  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe.paymentIntents.create(
      {
        amount,
        currency: currency.toLowerCase(),
        automatic_payment_methods: { enabled: true, allow_redirects: "never" },
        description: `Order ${order.orderNumber || ""} payment`.trim(),
        metadata: {
          kind: ORDER_PAY_CHECKOUT_KIND,
          orderId: String(order._id),
          orderNumber: String(order.orderNumber || ""),
        },
        ...(receiptEmail ? { receipt_email: receiptEmail } : {}),
        ...(params.stripeCustomerId ? { customer: params.stripeCustomerId } : {}),
      },
      // Two concurrent clicks get the same intent from Stripe rather than two
      // chargeable ones. Keyed on the order and the amount so that a partial
      // refund or an edit that changed what is owed cannot reuse an intent for
      // the old figure — and on the receipt address, so that a request can
      // never differ from the one first sent under its key.
      {
        // The Customer joins the key when there is one: an intent made for
        // the pay link (none) and one for the app (the shopper's) differ.
        idempotencyKey: `order-pay:${String(order._id)}:${amount}:${currency}:${receiptKey(receiptEmail)}${
          params.stripeCustomerId ? `:${params.stripeCustomerId}` : ""
        }`,
      },
    );
  } catch (error) {
    // Stripe's own text names the idempotency key and other internals; the
    // shopper is told what they can do instead.
    console.error(
      `Failed to start a pay-link card payment for order ${String(order._id)}:`,
      error,
    );
    throw new ValidationError(
      "Card payment could not be started. Please try again in a moment.",
    );
  }

  if (!intent.client_secret) {
    throw new ValidationError("Card payment could not be started");
  }

  return {
    clientSecret: intent.client_secret,
    paymentIntentId: intent.id,
    amount: due,
    currency,
  };
}

/** A receipt address as it appears in an idempotency key: hashed, never raw. */
function receiptKey(email: string | undefined): string {
  if (!email) return "none";
  return createHash("sha256")
    .update(email.trim().toLowerCase())
    .digest("hex")
    .slice(0, 16);
}

type OrderPaySettlement =
  | { settled: true; alreadyPaid?: boolean; orderId: string }
  | { settled: false; reason: "not_ours" | "not_succeeded" | "mismatch" | "gone" };

/**
 * Record a pay-link card payment against its order.
 *
 * Called from two places that race each other — the shopper's confirm call and
 * Stripe's webhook — and safe either way: `finalizeCapturedOrder` guards its
 * write on the order still being unpaid, so whichever lands first does the
 * work and the other is told it was already paid.
 */
export async function settleOrderPayIntent(
  intent: Stripe.PaymentIntent,
  settings?: SettingsDocument,
): Promise<OrderPaySettlement> {
  const metadata = (intent.metadata || {}) as Record<string, string | undefined>;
  if (metadata.kind !== ORDER_PAY_CHECKOUT_KIND) {
    return { settled: false, reason: "not_ours" };
  }
  const orderId = String(metadata.orderId || "");
  if (!Types.ObjectId.isValid(orderId)) {
    return { settled: false, reason: "gone" };
  }
  if (intent.status !== "succeeded") {
    return { settled: false, reason: "not_succeeded" };
  }

  const resolved = settings || (await getSettings());
  const currency = String(intent.currency || "").toUpperCase();
  const paid = fromStripeAmount(Number(intent.amount_received || intent.amount), currency);

  let result;
  try {
    result = await finalizePayLinkPayment({
    provider: {
      // The method the order carried is the one that FAILED. What settles it
      // is a card, and the refund, custody and payout rules all read this
      // field, so it is corrected in the same write that records the money.
      paymentMethod: "card",
      label: "Card",
      recoveryGateway: "stripe",
    },
    // Deliberately ignores the scope's `paymentMethod`: the whole point of a
    // pay link is that a card settles an order raised against another gateway.
    findOrder: () => Order.findOne({ _id: orderId }),
    notFoundMessage: "Order not found for this payment",
    verify: async (order) => {
      const expected = toStripeAmount(
        payLinkDue(order as unknown as PayableOrder),
        String(order.currency || currency).toUpperCase(),
      );
      const received = Number(intent.amount_received || intent.amount || 0);
      if (
        String(order.currency || currency).toUpperCase() !== currency ||
        received < expected
      ) {
        // Short or in the wrong currency: recording it as payment in full
        // would ship goods for money that never covered them.
        throw new ValidationError(
          "This payment does not match what the order owes",
        );
      }
      const fee = await fetchStripePaymentFee(
        stripeClientFor(resolved),
        intent.id,
      );
      return {
        paymentId: intent.id,
        paymentUpdate: {
          paymentMethod: "card",
          ...gatewayFeeUpdate(fee),
        },
      };
    },
      settings: resolved,
      customerEmail: intent.receipt_email || undefined,
      // What the failed payment's email offered, and what brought it back.
      recoveredVia: "pay_link",
    });
  } catch (error) {
    // The card was charged on the shopper's browser before this ran, so a
    // refusal here is money this store is holding and cannot account for.
    // Saying so is the whole job: the webhook will retry, and meanwhile a
    // person can see the charge and decide.
    console.error(
      `Failed to settle a pay-link payment for order ${orderId} (${paid} ${currency}):`,
      error,
    );
    await reportUnrecordablePayLinkCharge({
      intent,
      orderId,
      amount: paid,
      currency,
      why: error instanceof Error ? error.message : "unknown error",
      refunded: false,
    });
    throw error;
  }

  // Paid twice: this card went through while the payment the order was
  // waiting for finally landed — a mobile-money push approved late, a webhook
  // that arrived while the shopper was typing their card. The order owes
  // nothing, so this money is not ours to keep.
  //
  // But "already paid" is also what the second settlement of THIS payment
  // hears: the shopper's confirm and Stripe's webhook each settle the same
  // intent, and whichever comes second lands here. That is not a second
  // charge — refunding it sent back the very payment the order was paid with.
  // Only a payment the order did not record is a duplicate, as Razorpay's
  // `returnSecondRazorpayPayment` has it.
  //
  // Only the card path can reach this. PayPal's twin captures INSIDE `verify`,
  // which `finalizeCapturedOrder` never reaches on an order already paid, so
  // its approval simply lapses with nothing taken.
  if (result.alreadyPaid && !(await isRecordedPayment(orderId, intent.id))) {
    await refundDuplicatePayLinkCharge({
      intent,
      orderId,
      amount: paid,
      currency,
      settings: resolved,
    });
  }

  return {
    settled: true,
    alreadyPaid: result.alreadyPaid,
    orderId: result.orderId,
  };
}

/** Whether the order's recorded payment is this one. */
async function isRecordedPayment(orderId: string, paymentId: string): Promise<boolean> {
  const order = await Order.findById(orderId)
    .select("paymentId codBalancePayment.paymentId")
    .lean<{ paymentId?: string | null; codBalancePayment?: { paymentId?: string | null } | null } | null>();
  // The rest of an advance order, paid by this card, is recorded beside it.
  return (
    String(order?.paymentId || "") === paymentId ||
    String(order?.codBalancePayment?.paymentId || "") === paymentId
  );
}

/**
 * Send back a pay-link charge the order turned out not to need, and say so.
 *
 * Refunded rather than kept, and announced either way: a shopper who paid
 * twice for one order notices, and a merchant who has to explain it needs to
 * have been told first.
 */
async function refundDuplicatePayLinkCharge(params: {
  intent: Stripe.PaymentIntent;
  orderId: string;
  amount: number;
  currency: string;
  settings: SettingsDocument;
}): Promise<void> {
  let refunded = false;
  try {
    await stripeClientFor(params.settings).refunds.create({
      payment_intent: params.intent.id,
      reason: "duplicate",
    });
    refunded = true;
  } catch (error) {
    console.error(
      `Failed to refund a duplicate pay-link charge (${params.intent.id}):`,
      error,
    );
  }

  const { recordChargeFailure } = await import(
    "@/lib/payments/payment-transactions"
  );
  // `cancelled`, not `failed`: the card worked, the money simply did not stay.
  // Recorded as a charge that collected nothing rather than as a refund on the
  // order, which would tell the ledger the shopper had money back for goods.
  await recordChargeFailure({
    provider: "stripe",
    paymentMethod: "card",
    orderId: params.orderId,
    externalId: params.intent.id,
    amount: params.amount,
    currency: params.currency,
    status: "cancelled",
    failureCode: "duplicate_payment",
    gatewayMessage: refunded
      ? "Paid twice; this charge was refunded automatically."
      : "Paid twice; the automatic refund failed.",
    source: "webhook",
    dedupeKey: `order-pay-duplicate:${params.intent.id}`,
  });

  await reportUnrecordablePayLinkCharge({
    intent: params.intent,
    orderId: params.orderId,
    amount: params.amount,
    currency: params.currency,
    why: "the order had already been paid for",
    refunded,
  });
}

/** Tell the admins about money taken that the order could not account for. */
async function reportUnrecordablePayLinkCharge(params: {
  intent: Stripe.PaymentIntent;
  orderId: string;
  amount: number;
  currency: string;
  why: string;
  refunded: boolean;
}): Promise<void> {
  const { notifyAdminsPaymentAnomaly } = await import(
    "@/lib/notifications/notifications"
  );
  await notifyAdminsPaymentAnomaly({
    title: params.refunded
      ? "Duplicate payment link charge refunded"
      : "A payment link charge could not be applied",
    message: `${params.amount} ${params.currency} was charged through a payment link for order ${params.orderId}, and ${params.why}. ${
      params.refunded
        ? "It has been refunded automatically; no action is needed unless the shopper says otherwise."
        : `Check Stripe payment ${params.intent.id} and refund it by hand if the order does not need it.`
    }`,
    paymentIntentId: params.intent.id,
    // One notice per charge, however many times the webhook retries.
    dedupeKey: `order-pay-anomaly:${params.intent.id}`,
  }).catch((error) =>
    console.error("Failed to raise a pay-link payment anomaly:", error),
  );
}

/* ------------------------------------------------------------------ */
/* PayPal                                                              */
/* ------------------------------------------------------------------ */

type OrderPayPayPalResult =
  | { alreadyPaid: true }
  | { alreadyPaid?: false; approvalUrl: string; paypalOrderId: string };

function payPalCredentialsFor(settings: SettingsDocument) {
  const paypal = settings.payment?.paypal;
  if (!paypal?.enabled) {
    throw new ValidationError("PayPal is not available right now");
  }
  const creds = resolvePayPalCredentials(paypal);
  if (!creds.clientId || !creds.clientSecret) {
    throw new ValidationError("PayPal is not configured");
  }
  return {
    clientId: creds.clientId,
    clientSecret: creds.clientSecret,
    mode: creds.mode,
  };
}

/**
 * Raise a PayPal order for what this order still owes.
 *
 * The approval is recorded in its own field rather than the checkout's, so the
 * two never fight over one reference; a fresh attempt simply replaces an
 * abandoned one, which costs nobody anything because PayPal moves no money
 * until this app captures.
 *
 * The return and cancel URLs come from the caller's own request and never from
 * a request body, so this cannot be turned into an open redirect.
 */
export async function createOrderPayPayPalOrder(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
  returnUrl: string;
  cancelUrl: string;
  settings?: SettingsDocument;
}): Promise<OrderPayPayPalResult> {
  const order = await loadPayableOrder(params);
  assertNotPushAdvance(order);
  await assertCodBalanceUnbooked(order);
  if (!isOrderPayable(order)) return { alreadyPaid: true };

  const settings = params.settings || (await getSettings());
  const creds = payPalCredentialsFor(settings);
  const due = getOrderPayAmountDue(order);
  if (!(due > 0)) return { alreadyPaid: true };

  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("paypal", currency);
  if ((order as unknown as { coupon?: { couponId?: unknown } }).coupon?.couponId) await (await import("@/lib/catalog/coupon-usage")).bindOrderCoupon(String(order._id));

  const { createPayPalOrder } = await import("@/lib/payments/paypal");
  const { orderId: paypalOrderId, approvalUrl } = await createPayPalOrder({
    creds,
    currency,
    total: due,
    returnUrl: params.returnUrl,
    cancelUrl: params.cancelUrl,
    // Tells a pay-link approval apart from a checkout's in PayPal's own
    // dashboard, where support questions are answered.
    referenceId: `PAY-${String(order._id)}`,
  });

  // Guarded on the order still being unpaid: a card payment that landed while
  // the PayPal order was being raised must not leave a second way to pay.
  const stamped = await Order.updateOne(
    {
      _id: order._id,
      status: { $ne: ORDER_STATUS.CANCELLED },
      paymentStatus: { $in: stampableStatuses(order) },
    },
    { $set: { payLinkPaypalOrderId: paypalOrderId } },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  return { approvalUrl, paypalOrderId };
}

/**
 * Capture a "pay now" PayPal approval and record it on its order.
 *
 * Returns `notOurs` when the PayPal order belongs to something else — a
 * checkout, a balance, a vendor's subscription — so the capture route can hand
 * it on rather than failing a payment the shopper has already approved.
 *
 * The capture happens INSIDE `verify`, which is what makes this safe: an order
 * cancelled while the shopper was at PayPal is never captured at all, rather
 * than captured and then refunded onto their statement twice over.
 */
export async function settleOrderPayFromPayPal(params: {
  paypalOrderId: string;
  settings?: SettingsDocument;
  sessionUserId?: string;
  customerEmail?: string;
}): Promise<
  | { notOurs: true }
  | { notOurs?: false; orderId: string; orderNumber: string; alreadyPaid: boolean }
> {
  const existing = await Order.findOne({
    payLinkPaypalOrderId: params.paypalOrderId,
  })
    .select("_id")
    .lean<{ _id: unknown } | null>();
  if (!existing) return { notOurs: true };

  const settings = params.settings || (await getSettings());
  const creds = payPalCredentialsFor(settings);
  const { captureOrReadPayPalOrder } = await import("@/lib/payments/paypal");
  const { paypalFee } = await import("@/lib/payments/gateway-fee");

  const result = await finalizePayLinkPayment({
    provider: {
      paymentMethod: "paypal",
      label: "PayPal",
      recoveryGateway: "paypal",
      capturesOnVerify: true,
    },
    // By the PayPal reference alone, for the same reason the card path does:
    // the order's own method is the one that failed.
    findOrder: () =>
      Order.findOne({ payLinkPaypalOrderId: params.paypalOrderId }),
    notFoundMessage: "Order not found for PayPal capture",
    verify: async (order) => {
      const capture = await captureOrReadPayPalOrder({
        creds,
        orderId: params.paypalOrderId,
      });
      if (!capture.captureId) {
        throw new ValidationError("PayPal capture failed: missing capture id");
      }

      const first = capture.raw?.purchase_units?.[0]?.payments?.captures?.[0];
      // The CAPTURE's status, never the order's: PayPal marks an order
      // COMPLETED while holding the capture PENDING, and a pending capture
      // can still be denied.
      if (first?.status !== "COMPLETED") {
        throw new ValidationError(
          `PayPal payment not completed yet: ${first?.status || "unknown"}`,
        );
      }
      const capturedAmount = first?.amount?.value;
      const capturedCurrency = first?.amount?.currency_code;
      if (
        typeof capturedAmount !== "string" ||
        typeof capturedCurrency !== "string"
      ) {
        throw new ValidationError(
          "PayPal capture response is missing amount details",
        );
      }

      const expectedCurrency = String(
        order.currency || settings.general?.defaultCurrency || "USD",
      ).toUpperCase();
      if (capturedCurrency !== expectedCurrency) {
        throw new ValidationError("PayPal currency mismatch");
      }
      const capturedCents = Math.round(Number(capturedAmount) * 100);
      const expectedCents = Math.round(payLinkDue(order as unknown as PayableOrder) * 100);
      if (!Number.isFinite(capturedCents) || capturedCents !== expectedCents) {
        throw new ValidationError("PayPal amount mismatch");
      }

      return {
        paymentId: capture.captureId,
        paymentUpdate: {
          paymentMethod: "paypal",
          paypalCaptureId: capture.captureId,
          ...gatewayFeeUpdate(paypalFee(capture.raw)),
        },
        customerEmail: capture.raw?.payer?.email_address || undefined,
      };
    },
    settings,
    sessionUserId: params.sessionUserId,
    customerEmail: params.customerEmail,
    recoveredVia: "pay_link",
  });

  return {
    orderId: result.orderId,
    orderNumber: result.orderNumber,
    alreadyPaid: result.alreadyPaid,
  };
}

/* ------------------------------------------------------------------ */
/* SSLCommerz                                                          */
/* ------------------------------------------------------------------ */

type OrderPaySslcommerzResult =
  | { alreadyPaid: true }
  | { alreadyPaid?: false; gatewayPageUrl: string; tranId: string };

/**
 * Open an SSLCommerz session for what this order still owes.
 *
 * Unlike PayPal, SSLCommerz takes the money on its own page, and its IPN can
 * land before the shopper is back — so the `tran_id` is stamped on the order
 * BEFORE the session opens, never after. A fresh session replaces the last
 * one's `tran_id`; one paid on an older session is still found, by the order
 * id it carries (`value_a`) and repeats in its `tran_id`.
 *
 * The return URLs come from the caller's own request and never from a request
 * body, so this cannot be turned into an open redirect.
 */
export async function createOrderPaySslcommerzSession(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
  returnUrls: SslcommerzReturnUrls;
  settings?: SettingsDocument;
}): Promise<OrderPaySslcommerzResult> {
  const order = await loadPayableOrder(params);
  assertNotPushAdvance(order);
  await assertCodBalanceUnbooked(order);
  if (!isOrderPayable(order)) return { alreadyPaid: true };

  const settings = params.settings || (await getSettings());
  if (!settings.payment?.sslcommerz?.enabled) {
    throw new ValidationError("SSLCommerz is not available right now");
  }
  const due = getOrderPayAmountDue(order);
  if (!(due > 0)) return { alreadyPaid: true };
  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("sslcommerz", currency);
  if ((order as unknown as { coupon?: { couponId?: unknown } }).coupon?.couponId) await (await import("@/lib/catalog/coupon-usage")).bindOrderCoupon(String(order._id));

  const [
    { buildSslcommerzTranId, createSslcommerzSession },
    { sslcommerzCredentialsFor },
    {
      assertSslcommerzAmount,
      sslcommerzAddress,
      sslcommerzPhone,
      sslcommerzProductName,
    },
    { appBaseUrl },
  ] = await Promise.all([
    import("@/lib/payments/sslcommerz"),
    import("@/lib/payments/sslcommerz-verify"),
    import("@/lib/payments/sslcommerz-session"),
    import("@/lib/app-url"),
  ]);
  assertSslcommerzAmount(due);
  const creds = sslcommerzCredentialsFor(settings);

  const details = await Order.findById(order._id)
    .select("billingAddress shippingAddress contactPhone digitalOnly items.name items.quantity")
    .lean<{
      billingAddress?: Record<string, string> | null;
      shippingAddress?: Record<string, string> | null;
      contactPhone?: string | null;
      digitalOnly?: boolean;
      items?: Array<{ name?: string; quantity?: number }>;
    } | null>();
  const email = await orderContactEmail(order);
  if (!email) {
    throw new ValidationError("SSLCommerz needs an email address for this order");
  }
  const billing = details?.billingAddress || details?.shippingAddress || null;
  const phone = sslcommerzPhone(
    billing?.phone,
    details?.shippingAddress?.phone,
    details?.contactPhone,
  );

  const tranId = buildSslcommerzTranId("pay_link", order._id);
  const stamped = await Order.updateOne(
    {
      _id: order._id,
      status: { $ne: ORDER_STATUS.CANCELLED },
      paymentStatus: { $in: stampableStatuses(order) },
    },
    { $set: { payLinkSslcommerzTranId: tranId } },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  const items = details?.items || [];
  const session = await createSslcommerzSession({
    creds,
    tranId,
    amount: due,
    currency,
    successUrl: params.returnUrls.success,
    failUrl: params.returnUrls.fail,
    cancelUrl: params.returnUrls.cancel,
    ipnUrl: `${appBaseUrl()}/api/payments/sslcommerz/ipn`,
    productName: sslcommerzProductName(items.map((item) => item.name)),
    productCategory: "General",
    productProfile: details?.digitalOnly ? "non-physical-goods" : "physical-goods",
    numOfItem: items.reduce(
      (sum, item) => sum + Math.max(1, Number(item.quantity) || 1),
      0,
    ),
    customer: { ...sslcommerzAddress(billing), email, phone },
    shipping: details?.digitalOnly
      ? undefined
      : sslcommerzAddress(details?.shippingAddress || billing),
    // The order the money is for, echoed back by the validation API — how a
    // payment on a session since replaced still finds its order.
    valueA: String(order._id),
  });

  return { gatewayPageUrl: session.gatewayPageUrl, tranId };
}

/**
 * The order a Pay now `tran_id` belongs to: the one it is stamped on, or —
 * for a session a later one replaced — the order the validation names, when
 * the `tran_id` carries that order's id.
 */
async function findPayLinkSslcommerzOrder(
  tranId: string,
  valueA: string | undefined,
): Promise<{ _id: unknown; orderNumber?: string } | null> {
  const stamped = await Order.findOne(byGatewayRef("payLinkSslcommerzTranId", tranId))
    .select("_id orderNumber")
    .lean<{ _id: unknown; orderNumber?: string } | null>();
  if (stamped) return stamped;
  const orderId = String(valueA || "");
  if (!Types.ObjectId.isValid(orderId)) return null;
  // `slp-<last 16 of the order id>-<time>`: a value_a the session did not
  // carry for this order cannot claim it.
  if (tranId.split("-")[1] !== orderId.slice(-16)) return null;
  return Order.findById(orderId)
    .select("_id orderNumber")
    .lean<{ _id: unknown; orderNumber?: string } | null>();
}

/**
 * Read a Pay now SSLCommerz payment and, once SSLCommerz says it was taken,
 * record it on its order — the IPN and the shopper's return both come here.
 *
 * Settles through `finalizeCapturedOrder` with the order's method corrected to
 * `sslcommerz` in the same write, `recoveredVia: "pay_link"`. A payment on an
 * order that a different payment paid first is sent back
 * (`refundDuplicateSslcommerzPayment`); one on an order cancelled meanwhile is
 * refunded by the finalizer.
 */
export async function settleOrderPayFromSslcommerz(params: {
  tranId: string;
  valId?: string;
  settings?: SettingsDocument;
  sessionUserId?: string;
}): Promise<
  | { notOurs: true }
  | {
      notOurs?: false;
      state: "paid" | "pending" | "failed";
      status: string;
      orderId: string;
      orderNumber: string;
      alreadyPaid: boolean;
    }
> {
  const settings = params.settings || (await getSettings());
  const [
    { readSslcommerzPayment, sslcommerzCredentialsFor },
    { provenSslcommerzPayment, refundDuplicateSslcommerzPayment, reportSslcommerzRisk },
  ] = await Promise.all([
    import("@/lib/payments/sslcommerz-verify"),
    import("@/lib/payments/sslcommerz-orders"),
  ]);

  // Callers send only Pay now `tran_id`s here (`sslcommerzTranIdKind`).
  const reading = await readSslcommerzPayment({
    creds: sslcommerzCredentialsFor(settings),
    tranId: params.tranId,
    valId: params.valId,
  });
  const order = await findPayLinkSslcommerzOrder(
    params.tranId,
    reading.transaction?.value_a,
  );
  if (!order) return { notOurs: true };

  if (reading.state !== "paid" || !reading.transaction) {
    return {
      state: reading.state,
      status: reading.status,
      orderId: String(order._id),
      orderNumber: order.orderNumber || "",
      alreadyPaid: false,
    };
  }
  const transaction = reading.transaction;

  const result = await finalizePayLinkPayment({
    provider: {
      paymentMethod: "sslcommerz",
      label: "SSLCommerz",
      recoveryGateway: "sslcommerz",
    },
    // By the order itself, for the reason the card path gives: the order's
    // own method is the one that failed.
    findOrder: () => Order.findOne({ _id: order._id }),
    notFoundMessage: "Order not found for SSLCommerz payment",
    onAlreadyPaid: (paidOrder) =>
      refundDuplicateSslcommerzPayment({ order: paidOrder, transaction, settings }),
    verify: (pending) => {
      const proven = provenSslcommerzPayment({
        transaction,
        tranId: params.tranId,
        currency: String(
          pending.currency || settings.general?.defaultCurrency || "BDT",
        ),
        amount: payLinkDue(pending as unknown as PayableOrder),
      });
      return {
        paymentId: proven.bankTranId,
        paymentUpdate: {
          paymentMethod: "sslcommerz",
          ...proven.paymentUpdate,
        },
        auditTransactionId: proven.bankTranId,
      };
    },
    settings,
    sessionUserId: params.sessionUserId,
    recoveredVia: "pay_link",
  });
  if (!result.alreadyPaid) await reportSslcommerzRisk(result, transaction);

  return {
    state: "paid",
    status: reading.status,
    orderId: result.orderId,
    orderNumber: result.orderNumber,
    alreadyPaid: result.alreadyPaid,
  };
}

/* ------------------------------------------------------------------ */
/* bKash                                                               */
/* ------------------------------------------------------------------ */

type OrderPayBkashResult =
  | { alreadyPaid: true }
  | { alreadyPaid?: false; bkashURL: string; paymentID: string };

/**
 * Open a bKash payment for what this order still owes.
 *
 * Stamped after it is created, as PayPal's approval is: bKash moves no money
 * until this app executes the payment, so a payment nobody comes back to costs
 * nobody anything, and a fresh one simply replaces it.
 */
export async function createOrderPayBkashPayment(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
  callbackUrl: string;
  settings?: SettingsDocument;
}): Promise<OrderPayBkashResult> {
  const order = await loadPayableOrder(params);
  assertNotPushAdvance(order);
  await assertCodBalanceUnbooked(order);
  if (!isOrderPayable(order)) return { alreadyPaid: true };

  const settings = params.settings || (await getSettings());
  if (!settings.payment?.bkash?.enabled) {
    throw new ValidationError("bKash is not available right now");
  }
  const due = getOrderPayAmountDue(order);
  if (!(due > 0)) return { alreadyPaid: true };
  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("bkash", currency);
  if ((order as unknown as { coupon?: { couponId?: unknown } }).coupon?.couponId) await (await import("@/lib/catalog/coupon-usage")).bindOrderCoupon(String(order._id));

  const [
    { buildBkashInvoiceNumber, createBkashPayment },
    { withBkashToken },
    { bkashCredentialsFor },
    { bangladeshMobile },
  ] = await Promise.all([
    import("@/lib/payments/bkash"),
    import("@/lib/payments/bkash-token"),
    import("@/lib/payments/bkash-orders"),
    import("@/lib/sms/phone"),
  ]);
  const creds = bkashCredentialsFor(settings);
  const details = await Order.findById(order._id)
    .select("billingAddress.phone shippingAddress.phone contactPhone")
    .lean<{
      billingAddress?: { phone?: string } | null;
      shippingAddress?: { phone?: string } | null;
      contactPhone?: string | null;
    } | null>();
  const invoice = buildBkashInvoiceNumber("pay_link", order._id);
  const phone =
    details?.billingAddress?.phone ||
    details?.shippingAddress?.phone ||
    details?.contactPhone ||
    "";

  const payment = await withBkashToken(creds, (token) =>
    createBkashPayment({
      creds,
      token,
      amount: due,
      payerReference: bangladeshMobile(phone)?.local ?? invoice,
      merchantInvoiceNumber: invoice,
      callbackUrl: params.callbackUrl,
    }),
  );

  // Guarded on the order still being unpaid: a payment that landed while this
  // one was being created must not leave a second way to pay.
  const stamped = await Order.updateOne(
    {
      _id: order._id,
      status: { $ne: ORDER_STATUS.CANCELLED },
      paymentStatus: { $in: stampableStatuses(order) },
    },
    {
      $set: {
        payLinkBkashPaymentId: payment.paymentID,
        payLinkBkashInvoiceNumber: invoice,
      },
    },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  return { bkashURL: payment.bkashURL, paymentID: payment.paymentID };
}

/**
 * Execute (or, from the webhook, only read) a Pay now bKash payment and record
 * it on its order.
 *
 * `capturesOnVerify`: the Execute happens INSIDE `verify`, so an order paid
 * another way meanwhile, or cancelled, is never executed — the approval simply
 * lapses, nothing is taken and nothing needs refunding. Returns `notOurs` for
 * a payment no Pay now link opened.
 */
export async function settleOrderPayFromBkash(params: {
  paymentID: string;
  mode: "execute" | "settle";
  reading?: BkashPayment;
  settings?: SettingsDocument;
  sessionUserId?: string;
}): Promise<
  | { notOurs: true }
  | { notOurs?: false; orderId: string; orderNumber: string; alreadyPaid: boolean }
> {
  const existing = await Order.findOne(byGatewayRef("payLinkBkashPaymentId", params.paymentID))
    .select("_id")
    .lean<{ _id: unknown } | null>();
  if (!existing) return { notOurs: true };

  const settings = params.settings || (await getSettings());
  const [
    { queryBkashPayment },
    { withBkashToken },
    { bkashCredentialsFor, executeOrReadBkashPayment, provenBkashPayment },
  ] = await Promise.all([
    import("@/lib/payments/bkash"),
    import("@/lib/payments/bkash-token"),
    import("@/lib/payments/bkash-orders"),
  ]);

  const result = await finalizePayLinkPayment({
    provider: {
      paymentMethod: "bkash",
      label: "bKash",
      recoveryGateway: "bkash",
      capturesOnVerify: true,
    },
    // By the bKash reference alone, for the reason the card path gives: the
    // order's own method is the one that failed.
    findOrder: () => Order.findOne(byGatewayRef("payLinkBkashPaymentId", params.paymentID)),
    notFoundMessage: "Order not found for bKash payment",
    verify: async (pending) => {
      const amount = payLinkDue(pending as unknown as PayableOrder);
      const invoice = String(
        (pending as unknown as { payLinkBkashInvoiceNumber?: string })
          .payLinkBkashInvoiceNumber || "",
      ) || undefined;
      const creds = bkashCredentialsFor(settings);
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
        currency: String(
          pending.currency || settings.general?.defaultCurrency || "BDT",
        ),
        amount,
      });
      return {
        paymentId: trxID,
        paymentUpdate: {
          paymentMethod: "bkash",
          // What a refund of this payment names.
          bkashPaymentId: params.paymentID,
          bkashTrxId: trxID,
          ...(invoice ? { bkashMerchantInvoiceNumber: invoice } : {}),
        },
        auditTransactionId: trxID,
      };
    },
    settings,
    sessionUserId: params.sessionUserId,
    recoveredVia: "pay_link",
  });

  return {
    orderId: result.orderId,
    orderNumber: result.orderNumber,
    alreadyPaid: result.alreadyPaid,
  };
}

/* ------------------------------------------------------------------ */
/* PayMate                                                             */
/* ------------------------------------------------------------------ */

type OrderPayPaymateResult =
  | { alreadyPaid: true }
  | { alreadyPaid?: false; checkoutUrl: string; tranId: string };

/**
 * Open a PayMate checkout session for what this order still owes.
 *
 * PayMate takes the money on its own page and its webhook can land before the
 * shopper is back, so the reference is stamped on the order BEFORE the
 * session opens, as SSLCommerz's is. Each tap opens a session under a fresh
 * reference for what is owed then; one paid on an older session is still
 * found through the order's `gatewayRefs`, which keep every reference it held.
 *
 * `returnUrl` is the return bridge, built by the caller from its own request
 * and never from a request body.
 */
export async function createOrderPayPaymateSession(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
  returnUrl: string;
  settings?: SettingsDocument;
}): Promise<OrderPayPaymateResult> {
  const order = await loadPayableOrder(params);
  assertNotPushAdvance(order);
  await assertCodBalanceUnbooked(order);
  if (!isOrderPayable(order)) return { alreadyPaid: true };

  const settings = params.settings || (await getSettings());
  if (!settings.payment?.paymate?.enabled) {
    throw new ValidationError("PayMate is not available right now");
  }
  const due = getOrderPayAmountDue(order);
  if (!(due > 0)) return { alreadyPaid: true };
  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("paymate", currency);
  if ((order as unknown as { coupon?: { couponId?: unknown } }).coupon?.couponId) await (await import("@/lib/catalog/coupon-usage")).bindOrderCoupon(String(order._id));

  const [
    { buildPaymateTranId, createPaymateCheckoutSession },
    { paymateCredentialsFor },
    { paymateDescription, paymateWalletPhone },
  ] = await Promise.all([
    import("@/lib/payments/paymate"),
    import("@/lib/payments/paymate-verify"),
    import("@/lib/payments/paymate-session"),
  ]);
  const creds = paymateCredentialsFor(settings);
  const details = await Order.findById(order._id)
    .select("billingAddress.phone shippingAddress.phone contactPhone items.name")
    .lean<{
      billingAddress?: { phone?: string } | null;
      shippingAddress?: { phone?: string } | null;
      contactPhone?: string | null;
      items?: Array<{ name?: string }>;
    } | null>();

  const tranId = buildPaymateTranId("pay_link", order._id);
  const stamped = await Order.updateOne(
    {
      _id: order._id,
      status: { $ne: ORDER_STATUS.CANCELLED },
      paymentStatus: { $in: stampableStatuses(order) },
    },
    { $set: { payLinkPaymateTranId: tranId } },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  const session = await createPaymateCheckoutSession({
    creds,
    reference: tranId,
    amount: due,
    currency,
    returnUrl: params.returnUrl,
    description: paymateDescription((details?.items || []).map((item) => item.name)),
    phone: paymateWalletPhone(
      details?.billingAddress?.phone,
      details?.shippingAddress?.phone,
      details?.contactPhone,
    ),
  });
  return { checkoutUrl: session.checkoutUrl, tranId };
}

type PayLinkPaymateOrder = PayableOrder & {
  _id: unknown;
  orderNumber?: string;
  payLinkPaymateTranId?: string;
  payLinkPaymatePaymentId?: string;
};

/**
 * The order a Pay now reference belongs to: the one holding it, or the one
 * that held it before a newer session replaced it. By the `gatewayRefs` entry
 * alone, which keeps every reference an order held, not by the field, which
 * names only the latest.
 */
async function findPayLinkPaymateOrder(tranId: string): Promise<PayLinkPaymateOrder | null> {
  return Order.findOne({ gatewayRefs: gatewayRef("payLinkPaymateTranId", tranId) })
    .select(
      "_id orderNumber payLinkPaymateTranId payLinkPaymatePaymentId status paymentStatus paymentMethod channel codAdvance codBalanceAmount codBalancePayment subOrders.status coupon",
    )
    .lean<PayLinkPaymateOrder | null>();
}

/**
 * Read a Pay now PayMate payment and, once PayMate says it succeeded, record
 * it on its order — the webhook and the shopper's verify both come here.
 *
 * `paymentId` comes from the webhook, the only thing that names one. A verify
 * passes none and reads the payment the webhook last named for the order's
 * current session: `pending` until there is one. Settles through
 * `finalizeCapturedOrder` with the order's method corrected to `paymate`,
 * `recoveredVia: "pay_link"`. A payment on an order a different payment paid
 * first is sent back; one on an order cancelled meanwhile is refunded by the
 * finalizer.
 */
export async function settleOrderPayFromPaymate(params: {
  tranId: string;
  paymentId?: string;
  settings?: SettingsDocument;
  sessionUserId?: string;
}): Promise<
  | { notOurs: true }
  | {
      notOurs?: false;
      state: "paid" | "pending" | "failed";
      status: string;
      orderId: string;
      orderNumber: string;
      alreadyPaid: boolean;
    }
> {
  const order = await findPayLinkPaymateOrder(params.tranId);
  if (!order) return { notOurs: true };
  const settings = params.settings || (await getSettings());
  const orderId = String(order._id);
  const orderNumber = order.orderNumber || "";
  const current = params.tranId === order.payLinkPaymateTranId;

  let paymentId = params.paymentId;
  if (paymentId) {
    if (current && paymentId !== order.payLinkPaymatePaymentId) {
      await Order.updateOne(
        { _id: order._id, paymentStatus: { $in: stampableStatuses(order) } },
        { $set: { payLinkPaymatePaymentId: paymentId } },
      );
    }
  } else if (current) {
    paymentId = order.payLinkPaymatePaymentId;
  }
  if (!paymentId) {
    return { state: "pending", status: "pending", orderId, orderNumber, alreadyPaid: false };
  }
  const settledBy = paymentId;

  const [
    { paymateCredentialsFor, readPaymatePayment },
    {
      paymateModeOf,
      provenPaymatePayment,
      refundDuplicatePaymatePayment,
      reportPaymateGatewayProblem,
    },
  ] = await Promise.all([
    import("@/lib/payments/paymate-verify"),
    import("@/lib/payments/paymate-orders"),
  ]);
  const reading = await readPaymatePayment({
    creds: paymateCredentialsFor(settings),
    paymentId: settledBy,
    tranId: params.tranId,
  });
  if (reading.problem) {
    await reportPaymateGatewayProblem({
      paymentId: settledBy,
      tranId: params.tranId,
      problem: reading.problem,
      link: `/admin/orders/${orderId}`,
    });
  }
  if (reading.state !== "paid") {
    return { state: reading.state, status: reading.status, orderId, orderNumber, alreadyPaid: false };
  }
  const payment = reading.payment;
  const mode = paymateModeOf(settings);

  const result = await finalizePayLinkPayment({
    provider: {
      paymentMethod: "paymate",
      label: "PayMate",
      recoveryGateway: "paymate",
    },
    // By the order itself, for the reason the card path gives: the order's
    // own method is the one that failed.
    findOrder: () => Order.findOne({ _id: order._id }),
    notFoundMessage: "Order not found for PayMate payment",
    onAlreadyPaid: (paidOrder) =>
      refundDuplicatePaymatePayment({ order: paidOrder, paymentId: settledBy, payment, settings }),
    verify: (pending) => {
      provenPaymatePayment({
        payment,
        paymentId: settledBy,
        tranId: params.tranId,
        currency: String(pending.currency || settings.general?.defaultCurrency || "ETB"),
        amount: payLinkDue(pending as unknown as PayableOrder),
        mode,
      });
      return {
        paymentId: settledBy,
        paymentUpdate: {
          paymentMethod: "paymate",
          // The order's one payment — what a refund of it names.
          paymatePaymentId: settledBy,
        },
        auditTransactionId: settledBy,
      };
    },
    settings,
    sessionUserId: params.sessionUserId,
    recoveredVia: "pay_link",
  });

  return {
    state: "paid",
    status: reading.status,
    orderId: result.orderId,
    orderNumber: result.orderNumber,
    alreadyPaid: result.alreadyPaid,
  };
}

/* ------------------------------------------------------------------ */
/* Duplicates on the gateways that take the money on their own page    */
/* ------------------------------------------------------------------ */

/**
 * A pay-link payment the order turned out not to need — paid meanwhile by
 * another payment — given back where the gateway can, and said either way.
 *
 * Only a payment the order did NOT record is a duplicate: the payer's return
 * and the gateway's notification each settle the same payment, and whichever
 * comes second is told "already paid" about the very payment the order holds.
 */
async function returnDuplicatePayLinkPayment(params: {
  orderId: string;
  orderNumber?: string;
  provider: "razorpay" | "paystack" | "pesapal";
  label: string;
  paymentId: string;
  amount: number;
  currency: string;
  /** Sends it back; absent where the gateway refunds only on approval. */
  refund?: () => Promise<unknown>;
}): Promise<void> {
  if (await isRecordedPayment(params.orderId, params.paymentId)) return;
  let refunded = false;
  if (params.refund) {
    try {
      await params.refund();
      refunded = true;
    } catch (error) {
      console.error(`Failed to refund a duplicate pay-link ${params.label} payment (${params.paymentId}):`, error);
    }
  }
  const { notifyAdminsPaymentAnomaly } = await import("@/lib/notifications/notifications");
  await notifyAdminsPaymentAnomaly({
    title: refunded
      ? `Duplicate ${params.label} payment link payment refunded`
      : `Duplicate ${params.label} payment link payment needs a refund`,
    message: `${params.amount} ${params.currency} was paid through a payment link for order ${params.orderNumber || params.orderId} (${params.label} ${params.paymentId}), but the order had already been paid. ${
      refunded
        ? "It has been refunded automatically; no action is needed unless the shopper says otherwise."
        : `Refund it from the ${params.label} dashboard.`
    }`,
    dedupeKey: `order-pay-duplicate:${params.provider}:${params.paymentId}`,
    link: `/admin/orders/${params.orderId}`,
  }).catch((error) => console.error("Failed to raise a pay-link payment anomaly:", error));
}

/* ------------------------------------------------------------------ */
/* Razorpay                                                            */
/* ------------------------------------------------------------------ */

type OrderPayRazorpayResult =
  | { alreadyPaid: true }
  | {
      alreadyPaid?: false;
      /** The store's public key, which Razorpay Checkout is opened with. */
      keyId: string;
      razorpayOrderId: string;
      /** In the currency's subunits, as Checkout takes it. */
      amount: number;
      currency: string;
      name: string;
      description: string;
      prefill: { email?: string; contact?: string };
    };

function razorpayCredentialsFor(settings: SettingsDocument) {
  const razorpay = settings.payment?.razorpay;
  if (!razorpay?.enabled) {
    throw new ValidationError("Razorpay is not available right now");
  }
  const { keyId, keySecret } = resolveRazorpayCredentials(razorpay);
  if (!keyId || !keySecret) {
    throw new ValidationError("Razorpay is not configured");
  }
  return { keyId, keySecret };
}

/**
 * Raise a Razorpay order for what this order still owes.
 *
 * Razorpay has no hosted page: its Checkout opens on the pay page itself, in
 * redirect mode, and brings the payer back through the callback bridge
 * (lib/payments/razorpay-callback.ts). The order is stamped after it is
 * raised, as PayPal's approval is — nothing can be paid on it before the page
 * has it — and a fresh one replaces an abandoned one. A payment on one since
 * replaced is still found through `gatewayRefs`.
 */
export async function createOrderPayRazorpayOrder(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
  settings?: SettingsDocument;
}): Promise<OrderPayRazorpayResult> {
  const order = await loadPayableOrder(params);
  assertNotPushAdvance(order);
  await assertCodBalanceUnbooked(order);
  if (!isOrderPayable(order)) return { alreadyPaid: true };

  const settings = params.settings || (await getSettings());
  const creds = razorpayCredentialsFor(settings);
  const due = getOrderPayAmountDue(order);
  if (!(due > 0)) return { alreadyPaid: true };
  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("razorpay", currency);
  if ((order as unknown as { coupon?: { couponId?: unknown } }).coupon?.couponId) await (await import("@/lib/catalog/coupon-usage")).bindOrderCoupon(String(order._id));

  const { createRazorpayOrder, toRazorpayAmountSubunits } = await import("@/lib/payments/razorpay");
  const razorpayOrder = await createRazorpayOrder({
    creds,
    amount: due,
    currency,
    // Tells a pay-link payment apart from a checkout's in Razorpay's dashboard.
    receipt: `PAY-${String(order._id)}`,
    notes: {
      kind: ORDER_PAY_CHECKOUT_KIND,
      orderId: String(order._id),
      orderNumber: String(order.orderNumber || ""),
    },
  });

  // Guarded on the order still being unpaid: a payment that landed while this
  // one was being raised must not leave a second way to pay.
  const stamped = await Order.updateOne(
    {
      _id: order._id,
      status: { $ne: ORDER_STATUS.CANCELLED },
      paymentStatus: { $in: stampableStatuses(order) },
    },
    { $set: { payLinkRazorpayOrderId: razorpayOrder.id } },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  const [email, details] = await Promise.all([
    orderContactEmail(order),
    Order.findById(order._id)
      .select("billingAddress.phone shippingAddress.phone contactPhone")
      .lean<{
        billingAddress?: { phone?: string } | null;
        shippingAddress?: { phone?: string } | null;
        contactPhone?: string | null;
      } | null>(),
  ]);
  const contact =
    details?.billingAddress?.phone || details?.shippingAddress?.phone || details?.contactPhone || "";

  return {
    keyId: creds.keyId,
    razorpayOrderId: razorpayOrder.id,
    amount: toRazorpayAmountSubunits(due, currency),
    currency,
    name: settings.general?.storeName || "Store",
    description: `Order ${order.orderNumber || ""}`.trim(),
    prefill: {
      ...(email ? { email } : {}),
      ...(contact ? { contact } : {}),
    },
  };
}

type PayLinkSettlement =
  | { notOurs: true }
  | {
      notOurs?: false;
      state: "paid" | "pending" | "failed";
      status: string;
      orderId: string;
      orderNumber: string;
      alreadyPaid: boolean;
    };

/**
 * Record a Pay now Razorpay payment on its order — the payer's return (with
 * Checkout's three fields, proven by their signature, or without them, when
 * the order's payments are read from Razorpay), and the webhook (with its own
 * payment, signature-checked on the body) all come here.
 *
 * `capturesOnVerify` for a payment Razorpay has only authorized: it is
 * captured inside `verify`, so one on an order paid or cancelled meanwhile is
 * never captured and simply lapses. Returns `notOurs` for a Razorpay order no
 * Pay now link raised.
 */
export async function settleOrderPayFromRazorpay(params: {
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  payment?: RazorpayPayment;
  settings?: SettingsDocument;
  sessionUserId?: string;
}): Promise<PayLinkSettlement> {
  const existing = await Order.findOne({
    gatewayRefs: gatewayRef("payLinkRazorpayOrderId", params.razorpayOrderId),
  })
    .select("_id orderNumber")
    .lean<{ _id: unknown; orderNumber?: string } | null>();
  if (!existing) return { notOurs: true };
  const orderId = String(existing._id);
  const orderNumber = existing.orderNumber || "";

  const settings = params.settings || (await getSettings());
  const creds = razorpayCredentialsFor(settings);
  const {
    captureAuthorizedRazorpayPayment,
    fetchRazorpayOrderPayments,
    fetchRazorpayPayment,
    refundRazorpayPayment,
    toRazorpayAmountSubunits,
    fromRazorpayAmountSubunits,
    verifyRazorpayPaymentSignature,
  } = await import("@/lib/payments/razorpay");
  const { razorpayFee } = await import("@/lib/payments/gateway-fee");

  let payment = params.payment;
  if (!payment && params.razorpayPaymentId) {
    const signed = verifyRazorpayPaymentSignature({
      orderId: params.razorpayOrderId,
      paymentId: params.razorpayPaymentId,
      signature: String(params.razorpaySignature || ""),
      keySecret: creds.keySecret,
    });
    if (!signed) throw new ValidationError("Razorpay payment signature mismatch");
    payment = await fetchRazorpayPayment({ creds, paymentId: params.razorpayPaymentId });
  } else if (!payment) {
    // Back without Checkout's fields: what went through on the order, if any.
    const payments = await fetchRazorpayOrderPayments({ creds, razorpayOrderId: params.razorpayOrderId });
    payment =
      payments.find((entry) => entry.status === "captured" || entry.captured === true) ??
      payments.find((entry) => entry.status === "authorized") ??
      payments[0];
  }
  if (!payment) {
    return { state: "pending", status: "created", orderId, orderNumber, alreadyPaid: false };
  }
  if (payment.order_id !== params.razorpayOrderId) {
    throw new ValidationError("Razorpay order mismatch");
  }
  const status = String(payment.status || "");
  const captured = status === "captured" || payment.captured === true;
  if (status === "failed") {
    return { state: "failed", status, orderId, orderNumber, alreadyPaid: false };
  }
  if (!captured && status !== "authorized") {
    return { state: "pending", status, orderId, orderNumber, alreadyPaid: false };
  }
  const offered = payment;

  const result = await finalizePayLinkPayment({
    provider: {
      paymentMethod: "razorpay",
      label: "Razorpay",
      recoveryGateway: "razorpay",
      capturesOnVerify: !captured,
    },
    // By the order itself, for the reason the card path gives: the order's
    // own method is the one that failed.
    findOrder: () => Order.findOne({ _id: existing._id }),
    notFoundMessage: "Order not found for Razorpay payment",
    verify: async (pending) => {
      const currency = String(pending.currency || settings.general?.defaultCurrency || "INR").toUpperCase();
      if (String(offered.currency || "").toUpperCase() !== currency) {
        throw new ValidationError("Razorpay currency mismatch");
      }
      const due = payLinkDue(pending as unknown as PayableOrder);
      if (Number(offered.amount) !== toRazorpayAmountSubunits(due, currency)) {
        throw new ValidationError("Razorpay amount mismatch");
      }
      const taken = captured
        ? offered
        : await captureAuthorizedRazorpayPayment({ creds, payment: offered, amount: due, currency });
      if (taken.status !== "captured" && taken.captured !== true) {
        throw new ValidationError(`Razorpay payment not captured: ${taken.status}`);
      }
      const balance = isCodBalancePayable(pending as unknown as PayableOrder);
      return {
        paymentId: taken.id,
        paymentUpdate: {
          paymentMethod: "razorpay",
          // What a refund of this payment names. The checkout's own Razorpay
          // order stays where it is; the balance keeps the link's beside it.
          razorpayPaymentId: taken.id,
          ...(balance ? { razorpayOrderId: params.razorpayOrderId } : {}),
          ...gatewayFeeUpdate(razorpayFee(taken)),
        },
        customerEmail: taken.email || undefined,
      };
    },
    settings,
    sessionUserId: params.sessionUserId,
    recoveredVia: "pay_link",
  });

  // Paid meanwhile by another payment: an authorisation lapses on its own,
  // a captured payment is sent back.
  if (result.alreadyPaid && captured) {
    const currency = String(offered.currency || "").toUpperCase();
    await returnDuplicatePayLinkPayment({
      orderId,
      orderNumber,
      provider: "razorpay",
      label: "Razorpay",
      paymentId: offered.id,
      amount: fromRazorpayAmountSubunits(Number(offered.amount || 0), currency),
      currency,
      refund: () =>
        refundRazorpayPayment({
          creds,
          paymentId: offered.id,
          notes: { reason: `Duplicate payment on order ${orderNumber}` },
        }),
    });
  }

  return {
    state: "paid",
    status,
    orderId: result.orderId,
    orderNumber: result.orderNumber,
    alreadyPaid: result.alreadyPaid,
  };
}

/* ------------------------------------------------------------------ */
/* Paystack                                                            */
/* ------------------------------------------------------------------ */

type OrderPayPaystackResult =
  | { alreadyPaid: true }
  | { alreadyPaid?: false; authorizationUrl: string; reference: string };

function paystackCredentialsFor(settings: SettingsDocument) {
  const paystack = settings.payment?.paystack;
  if (!paystack?.enabled) {
    throw new ValidationError("Paystack is not available right now");
  }
  const { secretKey, publicKey } = resolvePaystackCredentials(paystack);
  if (!secretKey) {
    throw new ValidationError("Paystack is not configured");
  }
  return { secretKey, publicKey: publicKey || "" };
}

/**
 * Open a Paystack transaction for what this order still owes.
 *
 * Paystack takes the money on its own page and its webhook can land before
 * the payer is back, so the reference is stamped on the order BEFORE the
 * transaction opens, as SSLCommerz's is. Each tap opens a fresh reference; one
 * paid on an older one is still found through `gatewayRefs`.
 *
 * `callbackUrl` is built by the caller from its own request, never from a
 * request body, and carries our reference itself rather than leaning on the
 * one Paystack adds.
 */
export async function createOrderPayPaystackTransaction(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
  /** Where Paystack sends the payer back, given our reference for the payment. */
  callbackUrl: (reference: string) => string;
  settings?: SettingsDocument;
}): Promise<OrderPayPaystackResult> {
  const order = await loadPayableOrder(params);
  assertNotPushAdvance(order);
  await assertCodBalanceUnbooked(order);
  if (!isOrderPayable(order)) return { alreadyPaid: true };

  const settings = params.settings || (await getSettings());
  const creds = paystackCredentialsFor(settings);
  const due = getOrderPayAmountDue(order);
  if (!(due > 0)) return { alreadyPaid: true };
  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("paystack", currency);
  if ((order as unknown as { coupon?: { couponId?: unknown } }).coupon?.couponId) await (await import("@/lib/catalog/coupon-usage")).bindOrderCoupon(String(order._id));
  const email = await orderContactEmail(order);
  if (!email) {
    throw new ValidationError("Paystack needs an email address for this order");
  }

  const reference = `spl-${String(order._id)}-${Date.now().toString(36)}`;
  const stamped = await Order.updateOne(
    {
      _id: order._id,
      status: { $ne: ORDER_STATUS.CANCELLED },
      paymentStatus: { $in: stampableStatuses(order) },
    },
    { $set: { payLinkPaystackReference: reference } },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  const { initializePaystackTransaction } = await import("@/lib/payments/paystack");
  const transaction = await initializePaystackTransaction({
    creds,
    email,
    amount: due,
    currency,
    reference,
    callbackUrl: params.callbackUrl(reference),
    metadata: { kind: ORDER_PAY_CHECKOUT_KIND, orderId: String(order._id) },
  });
  return { authorizationUrl: transaction.authorization_url, reference };
}

/**
 * Read a Pay now Paystack transaction and, once Paystack says it succeeded,
 * record it on its order — the webhook and the payer's return both come here.
 * Returns `notOurs` for a reference no Pay now link opened.
 */
export async function settleOrderPayFromPaystack(params: {
  reference: string;
  settings?: SettingsDocument;
  sessionUserId?: string;
}): Promise<PayLinkSettlement> {
  const existing = await Order.findOne({
    gatewayRefs: gatewayRef("payLinkPaystackReference", params.reference),
  })
    .select("_id orderNumber")
    .lean<{ _id: unknown; orderNumber?: string } | null>();
  if (!existing) return { notOurs: true };
  const orderId = String(existing._id);
  const orderNumber = existing.orderNumber || "";

  const settings = params.settings || (await getSettings());
  const creds = paystackCredentialsFor(settings);
  const {
    fromPaystackAmountSubunits,
    refundPaystackTransaction,
    toPaystackAmountSubunits,
    verifyPaystackTransaction,
  } = await import("@/lib/payments/paystack");
  const { paystackFee } = await import("@/lib/payments/gateway-fee");

  // Read back from Paystack, never taken from a notification's body.
  const transaction = await verifyPaystackTransaction({ creds, reference: params.reference });
  if (transaction.reference !== params.reference) {
    throw new ValidationError("Paystack reference mismatch");
  }
  const status = String(transaction.status || "");
  if (status !== "success") {
    const failed = ["failed", "abandoned", "reversed"].includes(status);
    return { state: failed ? "failed" : "pending", status, orderId, orderNumber, alreadyPaid: false };
  }
  const transactionId = String(transaction.id);

  const result = await finalizePayLinkPayment({
    provider: {
      paymentMethod: "paystack",
      label: "Paystack",
      recoveryGateway: "paystack",
    },
    findOrder: () => Order.findOne({ _id: existing._id }),
    notFoundMessage: "Order not found for Paystack transaction",
    verify: (pending) => {
      const currency = String(pending.currency || settings.general?.defaultCurrency || "NGN").toUpperCase();
      if (String(transaction.currency || "").toUpperCase() !== currency) {
        throw new ValidationError("Paystack currency mismatch");
      }
      const due = payLinkDue(pending as unknown as PayableOrder);
      if (Number(transaction.amount) !== toPaystackAmountSubunits(due, currency)) {
        throw new ValidationError("Paystack amount mismatch");
      }
      const balance = isCodBalancePayable(pending as unknown as PayableOrder);
      return {
        paymentId: transactionId,
        paymentUpdate: {
          paymentMethod: "paystack",
          // What a refund of this payment names.
          paystackTransactionId: transactionId,
          ...(balance ? { paystackReference: params.reference } : {}),
          ...gatewayFeeUpdate(paystackFee(transaction)),
        },
        customerEmail: transaction.customer?.email || undefined,
      };
    },
    settings,
    sessionUserId: params.sessionUserId,
    recoveredVia: "pay_link",
  });

  if (result.alreadyPaid) {
    const currency = String(transaction.currency || "").toUpperCase();
    await returnDuplicatePayLinkPayment({
      orderId,
      orderNumber,
      provider: "paystack",
      label: "Paystack",
      paymentId: transactionId,
      amount: fromPaystackAmountSubunits(Number(transaction.amount || 0), currency),
      currency,
      refund: () =>
        refundPaystackTransaction({
          creds,
          transaction: transactionId,
          reason: `Duplicate payment on order ${orderNumber}`,
        }),
    });
  }

  return {
    state: "paid",
    status,
    orderId: result.orderId,
    orderNumber: result.orderNumber,
    alreadyPaid: result.alreadyPaid,
  };
}

/* ------------------------------------------------------------------ */
/* Pesapal                                                             */
/* ------------------------------------------------------------------ */

type OrderPayPesapalResult =
  | { alreadyPaid: true }
  | { alreadyPaid?: false; redirectUrl: string; merchantReference: string };

function pesapalCredentialsFor(settings: SettingsDocument) {
  if (!settings.payment?.pesapal?.enabled) {
    throw new ValidationError("Pesapal is not available right now");
  }
  let creds;
  try {
    creds = getPesapalCredentials(resolvePesapalCredentials(settings.payment.pesapal));
  } catch {
    throw new ValidationError("Pesapal is not configured");
  }
  if (!creds.ipnId) {
    throw new ValidationError("Pesapal is not configured");
  }
  return creds;
}

/**
 * Submit a Pesapal order for what this order still owes.
 *
 * Our merchant reference is stamped before Pesapal is asked, and Pesapal's
 * tracking id once it answers: nothing can be paid before the payer has its
 * page, and its IPN for an unknown reference is retried. Each tap submits a
 * fresh reference; one paid on an older one is still found through
 * `gatewayRefs`.
 *
 * The callback and cancellation URLs are built by the caller from its own
 * request; Pesapal adds `OrderTrackingId` and `OrderMerchantReference` to the
 * first.
 */
export async function createOrderPayPesapalSession(params: {
  orderId: string;
  customerId?: string;
  viaAccessLink?: boolean;
  /** Where Pesapal sends the payer back, given our reference for the payment. */
  callbackUrl: (merchantReference: string) => string;
  cancellationUrl: string;
  settings?: SettingsDocument;
}): Promise<OrderPayPesapalResult> {
  const order = await loadPayableOrder(params);
  assertNotPushAdvance(order);
  await assertCodBalanceUnbooked(order);
  if (!isOrderPayable(order)) return { alreadyPaid: true };

  const settings = params.settings || (await getSettings());
  const creds = pesapalCredentialsFor(settings);
  const ipnId = String(creds.ipnId);
  const due = getOrderPayAmountDue(order);
  if (!(due > 0)) return { alreadyPaid: true };
  const currency = orderCurrency(order, settings);
  assertPaymentMethodSettles("pesapal", currency);
  if ((order as unknown as { coupon?: { couponId?: unknown } }).coupon?.couponId) await (await import("@/lib/catalog/coupon-usage")).bindOrderCoupon(String(order._id));
  const email = await orderContactEmail(order);
  if (!email) {
    throw new ValidationError("Pesapal needs an email address for this order");
  }

  const details = await Order.findById(order._id)
    .select("billingAddress shippingAddress contactPhone")
    .lean<{
      billingAddress?: Record<string, string> | null;
      shippingAddress?: Record<string, string> | null;
      contactPhone?: string | null;
    } | null>();
  const billing = details?.billingAddress || details?.shippingAddress || {};
  const nameParts = String(billing.fullName || "").trim().split(/\s+/).filter(Boolean);
  const firstName = billing.firstName || nameParts[0] || "Customer";

  const merchantReference = `ppl-${String(order._id).slice(-16)}-${Date.now().toString(36)}`;
  const stamped = await Order.updateOne(
    {
      _id: order._id,
      status: { $ne: ORDER_STATUS.CANCELLED },
      paymentStatus: { $in: stampableStatuses(order) },
    },
    { $set: { payLinkPesapalMerchantReference: merchantReference } },
  );
  if (!stamped.matchedCount) return { alreadyPaid: true };

  const submitted = await submitPesapalOrder({
    creds,
    merchantReference,
    currency,
    amount: due,
    description: `Order ${order.orderNumber || ""} payment`.trim(),
    callbackUrl: params.callbackUrl(merchantReference),
    cancellationUrl: params.cancellationUrl,
    notificationId: ipnId,
    billingAddress: {
      email_address: email,
      phone_number: billing.phone || details?.contactPhone || undefined,
      country_code: normalizePesapalCountryCode(billing.country),
      first_name: firstName,
      last_name: billing.lastName || nameParts.slice(1).join(" ") || firstName,
      line_1: billing.street,
      line_2: billing.apartment,
      city: billing.city,
      state: billing.state,
      postal_code: billing.postalCode,
      zip_code: billing.postalCode,
    },
  });
  if (
    !submitted.order_tracking_id ||
    !submitted.redirect_url ||
    submitted.merchant_reference !== merchantReference
  ) {
    throw new ValidationError("Pesapal returned an invalid order response");
  }
  await Order.updateOne(
    { _id: order._id, payLinkPesapalMerchantReference: merchantReference },
    { $set: { payLinkPesapalOrderTrackingId: submitted.order_tracking_id } },
  );
  return { redirectUrl: submitted.redirect_url, merchantReference };
}

/**
 * Read a Pay now Pesapal payment and, once Pesapal says it completed, record
 * it on its order — the IPN and the payer's return both come here, by our
 * merchant reference, the tracking id held to it.
 *
 * A payment Pesapal reversed is not walked back automatically, as a
 * checkout's is: the order may be part paid by an advance, or have shipped on
 * this money. The admins are told, and decide.
 */
export async function settleOrderPayFromPesapal(params: {
  merchantReference: string;
  orderTrackingId?: string;
  settings?: SettingsDocument;
  sessionUserId?: string;
}): Promise<PayLinkSettlement> {
  const existing = await Order.findOne({
    gatewayRefs: gatewayRef("payLinkPesapalMerchantReference", params.merchantReference),
  })
    .select("_id orderNumber payLinkPesapalMerchantReference payLinkPesapalOrderTrackingId")
    .lean<{
      _id: unknown;
      orderNumber?: string;
      payLinkPesapalMerchantReference?: string;
      payLinkPesapalOrderTrackingId?: string;
    } | null>();
  if (!existing) return { notOurs: true };
  const orderId = String(existing._id);
  const orderNumber = existing.orderNumber || "";
  const current = existing.payLinkPesapalMerchantReference === params.merchantReference;
  const orderTrackingId =
    params.orderTrackingId || (current ? existing.payLinkPesapalOrderTrackingId : undefined);
  if (!orderTrackingId) {
    return { state: "pending", status: "pending", orderId, orderNumber, alreadyPaid: false };
  }

  const settings = params.settings || (await getSettings());
  const creds = pesapalCredentialsFor(settings);
  const transaction = await getPesapalTransactionStatus({ creds, orderTrackingId });
  // Pesapal's own answer names our reference, or the tracking id is not ours.
  if (transaction.merchant_reference !== params.merchantReference) {
    throw new ValidationError("Pesapal merchant reference mismatch");
  }
  const state = getPesapalTransactionState(transaction);
  if (state === "reversed") {
    await reportPayLinkPesapalReversal({ orderId, orderNumber, orderTrackingId, transaction });
    return { state: "failed", status: state, orderId, orderNumber, alreadyPaid: false };
  }
  if (state !== "completed") {
    return {
      state: state === "failed" || state === "invalid" ? "failed" : "pending",
      status: state,
      orderId,
      orderNumber,
      alreadyPaid: false,
    };
  }
  const confirmationCode = String(transaction.confirmation_code || "").trim();
  const paymentId = confirmationCode || orderTrackingId;

  const result = await finalizePayLinkPayment({
    provider: {
      paymentMethod: "pesapal",
      label: "Pesapal",
      recoveryGateway: "pesapal",
    },
    findOrder: () => Order.findOne({ _id: existing._id }),
    notFoundMessage: "Order not found for Pesapal transaction",
    verify: (pending) => {
      const currency = String(pending.currency || settings.general?.defaultCurrency || "UGX").toUpperCase();
      if (String(transaction.currency || "").toUpperCase() !== currency) {
        throw new ValidationError("Pesapal currency mismatch");
      }
      const due = payLinkDue(pending as unknown as PayableOrder);
      if (Math.round(Number(transaction.amount) * 100) !== Math.round(due * 100)) {
        throw new ValidationError("Pesapal amount mismatch");
      }
      const balance = isCodBalancePayable(pending as unknown as PayableOrder);
      return {
        paymentId,
        paymentUpdate: {
          paymentMethod: "pesapal",
          // What a refund of this payment names.
          ...(confirmationCode ? { pesapalConfirmationCode: confirmationCode } : {}),
          ...(balance
            ? { pesapalOrderTrackingId: orderTrackingId, pesapalMerchantReference: params.merchantReference }
            : {}),
        },
        auditTransactionId: confirmationCode || null,
      };
    },
    settings,
    sessionUserId: params.sessionUserId,
    recoveredVia: "pay_link",
  });

  if (result.alreadyPaid) {
    // Pesapal refunds only once it approves a request: said, and left to a
    // person rather than requested from here.
    await returnDuplicatePayLinkPayment({
      orderId,
      orderNumber,
      provider: "pesapal",
      label: "Pesapal",
      paymentId,
      amount: Number(transaction.amount) || 0,
      currency: String(transaction.currency || "").toUpperCase(),
    });
  }

  return {
    state: "paid",
    status: state,
    orderId: result.orderId,
    orderNumber: result.orderNumber,
    alreadyPaid: result.alreadyPaid,
  };
}

/** Tell the admins Pesapal took back a pay-link payment. */
async function reportPayLinkPesapalReversal(params: {
  orderId: string;
  orderNumber: string;
  orderTrackingId: string;
  transaction: { amount?: number | string; currency?: string; confirmation_code?: string };
}): Promise<void> {
  const paymentId = String(params.transaction.confirmation_code || params.orderTrackingId);
  if (!(await isRecordedPayment(params.orderId, paymentId))) return;
  const { notifyAdminsPaymentAnomaly } = await import("@/lib/notifications/notifications");
  await notifyAdminsPaymentAnomaly({
    title: "Pesapal reversed a payment link payment",
    message: `Pesapal took back ${params.transaction.amount ?? ""} ${String(params.transaction.currency || "").toUpperCase()} paid through a payment link for order ${params.orderNumber || params.orderId} (${paymentId}). The order still reads as paid: check whether it shipped, then cancel and refund it or contest the reversal with Pesapal.`,
    dedupeKey: `order-pay-pesapal-reversed:${params.orderTrackingId}`,
    link: `/admin/orders/${params.orderId}`,
  }).catch((error) => console.error("Failed to report a Pesapal pay-link reversal:", error));
}
