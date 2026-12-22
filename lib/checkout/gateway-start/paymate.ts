import "server-only";
import { PAYMENT_STATUS } from "@/config/app.config";
import { Order } from "@/models";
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
  buildPaymateTranId,
  createPaymateCheckoutSession,
  getPaymateCredentials,
} from "@/lib/payments/paymate";
import {
  paymateDescription,
  paymateWalletPhone,
} from "@/lib/payments/paymate-session";
import { resolvePaymateCredentials } from "@/lib/settings/credentials";
import {
  openGatewayAttempt,
  withAttempt,
  type GatewayStartRequest,
} from "./attempt";
import type { GatewayCheckoutRecord } from "./types";

export interface PaymateCheckoutStart {
  record: GatewayCheckoutRecord;
  /** Our reference for the payment, which PayMate hands back. */
  tranId: string;
  /** PayMate's checkout page for this payment. */
  checkoutUrl: string;
  /** A retry of the same checkout. */
  resumed: boolean;
}

/**
 * Start paying for a prepared checkout with PayMate: a checkout session for
 * what is due now, and the pending order (or, switched over, the checkout
 * attempt) the webhook or the payer's verify will settle.
 *
 * `returnUrl` is the return bridge; PayMate adds its own `status` and
 * `reference` to it. A retry opens the session again under the same
 * reference rather than reusing the page it was sent to: PayMate answers the
 * same page for about 30 minutes and a fresh one after, where a stored page
 * would by then have expired.
 */
export async function startPaymateCheckout(
  draft: CheckoutDraft,
  options: {
    returnUrl: string;
    request: GatewayStartRequest;
  },
): Promise<PaymateCheckoutStart> {
  const {
    settings,
    cart,
    items,
    customerId,
    guestEmail,
    isMultiVendorEnabled,
    orderSettings,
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
    digitalOnly,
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
  const paymateSettings = settings.payment?.paymate;

  if (!paymateSettings?.enabled) {
    throw new ValidationError("PayMate is disabled");
  }

  const creds = getPaymateCredentials(resolvePaymateCredentials(paymateSettings));
  // One currency PayMate settles — prepareCheckout's currency gate turned
  // away any other.
  const currency = storeCurrencyCode(settings);
  const phone = paymateWalletPhone(
    normalizedBillingAddress.phone,
    normalizedShippingAddress.phone,
    checkoutDetails.contactPhone,
  );
  const description = paymateDescription(items.map((item) => item.productId?.name));
  const openSession = (tranId: string) =>
    createPaymateCheckoutSession({
      creds,
      reference: tranId,
      amount: paymentDueNow,
      currency,
      returnUrl: options.returnUrl,
      description,
      phone,
    });

  // A cash-on-delivery advance never writes an order before its money: a
  // pending COD order would never expire and would sit on the orders list.
  if (isAttemptGateway(settings, "paymate") || draft.codAdvance) {
    const reusable = await takeOverOpenAttempt({
      cartId: cart._id,
      paymentMethod: "paymate",
      fingerprint: attemptFingerprint,
    });
    const reusableTranId = String(reusable?.gateway?.paymateTranId || "");
    if (reusable && reusableTranId) {
      const session = await openSession(reusableTranId);
      await recordAttemptTry(reusable._id);
      await recordAttemptGatewayRefs(reusable._id, { checkoutUrl: session.checkoutUrl });
      return {
        record: { kind: "attempt", id: reusable._id, orderNumber: "" },
        tranId: reusableTranId,
        checkoutUrl: session.checkoutUrl,
        resumed: true,
      };
    }

    const attempt = await openGatewayAttempt(draft, "paymate", options.request);
    const tranId = buildPaymateTranId("checkout", attempt._id);
    const session = await withAttempt(attempt._id, () => openSession(tranId));

    await recordAttemptGatewayRefs(attempt._id, {
      paymateTranId: tranId,
      checkoutUrl: session.checkoutUrl,
    });

    return {
      record: { kind: "attempt", id: attempt._id, orderNumber: "" },
      tranId,
      checkoutUrl: session.checkoutUrl,
      resumed: false,
    };
  }

  const previous = await takeOverCheckoutAttempt({
    cartId: cart._id,
    paymentMethod: "paymate",
    fingerprint: attemptFingerprint,
  });
  if (previous?.paymateTranId) {
    const session = await openSession(previous.paymateTranId);
    await Order.updateOne(
      { _id: previous._id, paymentStatus: PAYMENT_STATUS.PENDING },
      { $set: { gatewayCheckoutUrl: session.checkoutUrl } },
    );
    return {
      record: { kind: "order", id: previous._id, orderNumber: previous.orderNumber },
      tranId: previous.paymateTranId,
      checkoutUrl: session.checkoutUrl,
      resumed: true,
    };
  }

  const tranId = buildPaymateTranId("checkout", cart._id);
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
    paymentMethod: "paymate",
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
    paymateTranId: tranId,
    ...attemptFields,
    gatewayCheckoutUrl: session.checkoutUrl,
    isMultiVendorEnabled,
    orderPrefix: orderSettings.prefix,
    // Must match the currency the session was opened in — the finalizer
    // compares PayMate's `currency` against the order's.
    currency,
  });

  return {
    record: { kind: "order", id: order._id, orderNumber: order.orderNumber },
    tranId,
    checkoutUrl: session.checkoutUrl,
    resumed: false,
  };
}
