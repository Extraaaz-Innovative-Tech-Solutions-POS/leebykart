import "server-only";
import { PAYMENT_STATUS } from "@/config/app.config";
import { ValidationError } from "@/lib/api/errors";
import {
  recordAttemptGatewayRefs,
  recordAttemptTry,
  takeOverOpenAttempt,
} from "@/lib/checkout/checkout-attempt-store";
import { takeOverCheckoutAttempt } from "@/lib/checkout/checkout-attempts";
import { createOrder } from "@/lib/checkout/checkout-order-document";
import type { CheckoutDraft } from "@/lib/checkout/prepare-checkout";
import { isAttemptGateway } from "@/lib/payments/attempt-gateways";
import { storeCurrencyCode } from "@/lib/payments/gateway-currencies";
import {
  buildBkashInvoiceNumber,
  createBkashPayment,
  type BkashCreatedPayment,
} from "@/lib/payments/bkash";
import { withBkashToken } from "@/lib/payments/bkash-token";
import { bkashCredentialsFor } from "@/lib/payments/bkash-orders";
import { bangladeshMobile } from "@/lib/sms/phone";
import {
  openGatewayAttempt,
  withAttempt,
  type GatewayStartRequest,
} from "./attempt";
import type { GatewayCheckoutRecord } from "./types";

export interface BkashCheckoutStart {
  record: GatewayCheckoutRecord;
  /** bKash's id for the payment: what Execute and Query go by. */
  paymentID: string;
  /** Our invoice number for it: what the webhook names. */
  merchantInvoiceNumber: string;
  /** bKash's page. */
  bkashURL: string;
  /** A retry of the same checkout, sent back to the page it made. */
  resumed: boolean;
}

/**
 * `payerReference`: the payer's bKash number when the checkout has a
 * Bangladeshi mobile (bKash fills it in on its page), in its local form
 * through the one shared rule; otherwise our invoice number, a reference
 * bKash shows nobody.
 */
function payerReferenceOf(draft: CheckoutDraft, invoice: string): string {
  const raw =
    draft.normalizedBillingAddress.phone ||
    draft.normalizedShippingAddress.phone ||
    draft.checkoutDetails.contactPhone ||
    "";
  return bangladeshMobile(raw)?.local ?? invoice;
}

/**
 * Start paying for a prepared checkout with bKash: a payment on bKash's page
 * for what is due now, and the pending order (or, switched over, the checkout
 * attempt) the payer's verify will execute and settle.
 *
 * `callbackUrl` is where bKash sends the payer back — the website's callback
 * bridge, or the shopper app's — with `paymentID` and `status` added. Nothing
 * moves until this app executes the payment, which it does only once it has
 * found the checkout again.
 */
export async function startBkashCheckout(
  draft: CheckoutDraft,
  options: {
    callbackUrl: string;
    request: GatewayStartRequest;
  },
): Promise<BkashCheckoutStart> {
  const {
    settings,
    cart,
    items,
    customerId,
    guestEmail,
    isMultiVendorEnabled,
    orderSettings,
    digitalOnly,
    normalizedShippingAddress,
    normalizedBillingAddress,
    checkoutDetails,
    subtotal,
    discount,
    tax,
    total,
    shippingCost,
    selectedShippingMethod,
    vendorShippingCosts,
    customsEstimate,
    pickupFulfillment,
    appliedCoupon,
    couponVendorShares,
    couponShippingShares,
    couponEligibleProductIds,
    paymentDueNow,
    attemptFingerprint,
    attemptFields,
    orderStoreCredit,
    attribution,
  } = draft;

  if (!settings.payment?.bkash?.enabled) {
    throw new ValidationError("bKash is disabled");
  }
  if (!(paymentDueNow > 0)) {
    throw new ValidationError("This order has nothing left to pay");
  }
  const creds = bkashCredentialsFor(settings);
  // One currency bKash takes — prepareCheckout's currency gate turned away
  // any other.
  const currency = storeCurrencyCode(settings);
  const openPayment = (invoice: string): Promise<BkashCreatedPayment> =>
    withBkashToken(creds, (token) =>
      createBkashPayment({
        creds,
        token,
        amount: paymentDueNow,
        payerReference: payerReferenceOf(draft, invoice),
        merchantInvoiceNumber: invoice,
        callbackUrl: options.callbackUrl,
      }),
    );

  // A cash-on-delivery advance never writes an order before its money: a
  // pending COD order would never expire and would sit on the orders list.
  if (isAttemptGateway(settings, "bkash") || draft.codAdvance) {
    const reusable = await takeOverOpenAttempt({
      cartId: cart._id,
      paymentMethod: "bkash",
      fingerprint: attemptFingerprint,
    });
    const reusablePaymentID = String(reusable?.gateway?.bkashPaymentId || "");
    const reusableInvoice = String(reusable?.gateway?.bkashMerchantInvoiceNumber || "");
    const hostedUrl = String(reusable?.gateway?.checkoutUrl || "");
    if (reusable && reusablePaymentID && reusableInvoice && hostedUrl) {
      await recordAttemptTry(reusable._id);
      return {
        record: { kind: "attempt", id: reusable._id, orderNumber: "" },
        paymentID: reusablePaymentID,
        merchantInvoiceNumber: reusableInvoice,
        bkashURL: hostedUrl,
        resumed: true,
      };
    }

    const attempt = await openGatewayAttempt(draft, "bkash", options.request);
    const invoice = buildBkashInvoiceNumber("checkout", attempt._id);
    const payment = await withAttempt(attempt._id, () => openPayment(invoice));

    await recordAttemptGatewayRefs(attempt._id, {
      bkashPaymentId: payment.paymentID,
      bkashMerchantInvoiceNumber: invoice,
      checkoutUrl: payment.bkashURL,
    });

    return {
      record: { kind: "attempt", id: attempt._id, orderNumber: "" },
      paymentID: payment.paymentID,
      merchantInvoiceNumber: invoice,
      bkashURL: payment.bkashURL,
      resumed: false,
    };
  }

  // A payment's page is reused only while it is fresh (an hour —
  // `attemptWindowMs`); older attempts are cancelled and a new one is made.
  const previous = await takeOverCheckoutAttempt({
    cartId: cart._id,
    paymentMethod: "bkash",
    fingerprint: attemptFingerprint,
  });
  if (
    previous?.bkashPaymentId &&
    previous.bkashMerchantInvoiceNumber &&
    previous.gatewayCheckoutUrl
  ) {
    return {
      record: { kind: "order", id: previous._id, orderNumber: previous.orderNumber },
      paymentID: previous.bkashPaymentId,
      merchantInvoiceNumber: previous.bkashMerchantInvoiceNumber,
      bkashURL: previous.gatewayCheckoutUrl,
      resumed: true,
    };
  }

  const invoice = buildBkashInvoiceNumber("checkout", cart._id);
  const payment = await openPayment(invoice);

  const order = await createOrder({
    // The store's service fee, as priced for this checkout.
    serviceFee: draft.serviceFee,
    ...checkoutDetails,
    storeCredit: orderStoreCredit,
    attribution,
    customerId,
    guestEmail,
    items,
    shippingAddress: normalizedShippingAddress,
    digitalOnly,
    billingAddress: normalizedBillingAddress,
    paymentMethod: "bkash",
    shippingMethod: selectedShippingMethod,
    customs: customsEstimate,
    vendorShippingCosts,
    fulfillment: pickupFulfillment,
    paymentStatus: PAYMENT_STATUS.PENDING,
    subtotal,
    discount,
    shippingCost,
    tax,
    total,
    coupon: appliedCoupon
      ? {
          code: appliedCoupon.code,
          type: appliedCoupon.type,
          value: appliedCoupon.value,
          couponId: appliedCoupon.couponId,
          reservationId: appliedCoupon.reservationId,
          vendorShares: couponVendorShares,
          eligibleProductIds: couponEligibleProductIds,
          shippingShares: couponShippingShares,
          fundedBy: appliedCoupon.fundedBy,
        }
      : undefined,
    bkashPaymentId: payment.paymentID,
    bkashMerchantInvoiceNumber: invoice,
    ...attemptFields,
    gatewayCheckoutUrl: payment.bkashURL,
    isMultiVendorEnabled,
    orderPrefix: orderSettings.prefix,
    // Must match the currency the payment was created in — the finalizer
    // compares bKash's currency against the order's.
    currency,
  });

  return {
    record: { kind: "order", id: order._id, orderNumber: order.orderNumber },
    paymentID: payment.paymentID,
    merchantInvoiceNumber: invoice,
    bkashURL: payment.bkashURL,
    resumed: false,
  };
}
