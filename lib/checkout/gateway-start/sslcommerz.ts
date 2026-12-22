import "server-only";
import { PAYMENT_STATUS } from "@/config/app.config";
import { ValidationError } from "@/lib/api/errors";
import { appBaseUrl } from "@/lib/app-url";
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
  buildSslcommerzTranId,
  createSslcommerzSession,
  getSslcommerzCredentials,
  type SslcommerzSession,
} from "@/lib/payments/sslcommerz";
import {
  assertSslcommerzAmount,
  sslcommerzAddress,
  sslcommerzPhone,
  sslcommerzProductName,
  type SslcommerzReturnUrls,
} from "@/lib/payments/sslcommerz-session";
import { resolveSslcommerzCredentials } from "@/lib/settings/credentials";
import {
  openGatewayAttempt,
  withAttempt,
  type GatewayStartRequest,
} from "./attempt";
import type { GatewayCheckoutRecord } from "./types";

export type { SslcommerzReturnUrls };

export interface SslcommerzCheckoutStart {
  record: GatewayCheckoutRecord;
  /** Our id for the payment, which SSLCommerz posts back and is read by. */
  tranId: string;
  /** SSLCommerz's hosted page. */
  gatewayPageUrl: string;
  /** A retry of the same checkout, sent back to the page it made. */
  resumed: boolean;
}

/** The IPN, on the configured public origin — see `startSslcommerzCheckout`. */
export const SSLCOMMERZ_IPN_PATH = "/api/payments/sslcommerz/ipn";

/**
 * Start paying for a prepared checkout with SSLCommerz: a session on
 * SSLCommerz's hosted page for what is due now, and the pending order (or,
 * switched over, the checkout attempt) the IPN or the payer's verify will
 * settle.
 *
 * `returnUrls` are where SSLCommerz posts the payer back to — the website's
 * return bridge, or the shopper app's. The IPN URL is always the configured
 * public origin: the request's own may be a LAN address SSLCommerz cannot
 * reach.
 */
export async function startSslcommerzCheckout(
  draft: CheckoutDraft,
  options: {
    returnUrls: SslcommerzReturnUrls;
    request: GatewayStartRequest;
  },
): Promise<SslcommerzCheckoutStart> {
  const {
    settings,
    cart,
    items,
    customerEmail,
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
  const sslcommerzSettings = settings.payment?.sslcommerz;

  if (!sslcommerzSettings?.enabled) {
    throw new ValidationError("SSLCommerz is disabled");
  }
  if (!customerEmail) {
    throw new ValidationError({
      email: ["Email is required for SSLCommerz checkout"],
    });
  }
  assertSslcommerzAmount(paymentDueNow);

  const creds = getSslcommerzCredentials(
    resolveSslcommerzCredentials(sslcommerzSettings),
  );
  const phone = sslcommerzPhone(
    normalizedBillingAddress.phone,
    normalizedShippingAddress.phone,
    checkoutDetails.contactPhone,
  );
  // One currency SSLCommerz settles — prepareCheckout's currency gate turned
  // away any other.
  const currency = storeCurrencyCode(settings);
  const numOfItem = items.reduce(
    (sum, item) => sum + Math.max(1, Number(item.quantity) || 1),
    0,
  );
  const productName = sslcommerzProductName(
    items.map((item) => item.productId?.name),
  );
  const openSession = (tranId: string): Promise<SslcommerzSession> =>
    createSslcommerzSession({
      creds,
      tranId,
      amount: paymentDueNow,
      currency,
      successUrl: options.returnUrls.success,
      failUrl: options.returnUrls.fail,
      cancelUrl: options.returnUrls.cancel,
      ipnUrl: `${appBaseUrl()}${SSLCOMMERZ_IPN_PATH}`,
      productName,
      productCategory: "General",
      productProfile: digitalOnly ? "non-physical-goods" : "physical-goods",
      numOfItem,
      customer: {
        ...sslcommerzAddress(normalizedBillingAddress),
        email: customerEmail,
        phone,
      },
      shipping: digitalOnly ? undefined : sslcommerzAddress(normalizedShippingAddress),
    });

  // A cash-on-delivery advance never writes an order before its money: a
  // pending COD order would never expire and would sit on the orders list.
  if (isAttemptGateway(settings, "sslcommerz") || draft.codAdvance) {
    const reusable = await takeOverOpenAttempt({
      cartId: cart._id,
      paymentMethod: "sslcommerz",
      fingerprint: attemptFingerprint,
    });
    const reusableTranId = String(reusable?.gateway?.sslcommerzTranId || "");
    const hostedUrl = String(reusable?.gateway?.checkoutUrl || "");
    if (reusable && reusableTranId && hostedUrl) {
      await recordAttemptTry(reusable._id);
      return {
        record: { kind: "attempt", id: reusable._id, orderNumber: "" },
        tranId: reusableTranId,
        gatewayPageUrl: hostedUrl,
        resumed: true,
      };
    }

    const attempt = await openGatewayAttempt(draft, "sslcommerz", options.request);
    const tranId = buildSslcommerzTranId("checkout", attempt._id);
    const session = await withAttempt(attempt._id, () => openSession(tranId));

    await recordAttemptGatewayRefs(attempt._id, {
      sslcommerzTranId: tranId,
      sslcommerzSessionKey: session.sessionKey,
      checkoutUrl: session.gatewayPageUrl,
    });

    return {
      record: { kind: "attempt", id: attempt._id, orderNumber: "" },
      tranId,
      gatewayPageUrl: session.gatewayPageUrl,
      resumed: false,
    };
  }

  // A session's page is reused only while it is fresh (an hour —
  // `attemptWindowMs`); older attempts are cancelled and a new one is made.
  const previous = await takeOverCheckoutAttempt({
    cartId: cart._id,
    paymentMethod: "sslcommerz",
    fingerprint: attemptFingerprint,
  });
  if (previous?.sslcommerzTranId && previous.gatewayCheckoutUrl) {
    return {
      record: { kind: "order", id: previous._id, orderNumber: previous.orderNumber },
      tranId: previous.sslcommerzTranId,
      gatewayPageUrl: previous.gatewayCheckoutUrl,
      resumed: true,
    };
  }

  const tranId = buildSslcommerzTranId("checkout", cart._id);
  const session = await openSession(tranId);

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
    paymentMethod: "sslcommerz",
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
    sslcommerzTranId: tranId,
    sslcommerzSessionKey: session.sessionKey,
    ...attemptFields,
    gatewayCheckoutUrl: session.gatewayPageUrl,
    isMultiVendorEnabled,
    orderPrefix: orderSettings.prefix,
    // Must match the currency the session was opened in — the finalizer
    // compares SSLCommerz's `currency_type` against the order's.
    currency,
  });

  return {
    record: { kind: "order", id: order._id, orderNumber: order.orderNumber },
    tranId,
    gatewayPageUrl: session.gatewayPageUrl,
    resumed: false,
  };
}
