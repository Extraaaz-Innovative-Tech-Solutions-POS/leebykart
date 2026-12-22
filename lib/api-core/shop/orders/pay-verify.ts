import {
  ORDER_PAY_REASONS,
  OrderPayVerification,
  OrderPayVerifyRequest,
} from "@/contracts/mobile/shop/v1/orders";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { ApiError, ValidationError } from "@/lib/api/errors";
import { withRequestScope } from "@/lib/api/request-scope";
import { CANCELLED_BEFORE_CAPTURE } from "@/lib/payments/finalize-order";
import { isPayLinkPaymentRecorded } from "@/lib/payments/cod-balance";
import {
  ORDER_PAY_CHECKOUT_KIND,
  settleOrderPayFromBkash,
  settleOrderPayFromPaymate,
  settleOrderPayFromPayPal,
  settleOrderPayFromPaystack,
  settleOrderPayFromPesapal,
  settleOrderPayFromRazorpay,
  settleOrderPayFromSslcommerz,
  settleOrderPayIntent,
} from "@/lib/payments/order-pay";
import { payPalCheckoutCredentials, readPayPalCheckoutState } from "@/lib/payments/paypal-verify";
import { getStripeForSecretKey, isStripeSecretKeyConfigured } from "@/lib/payments/stripe";
import { resolveStripeCredentials } from "@/lib/settings/credentials";
import { Order } from "@/models";
import { getSettings } from "@/models/settings.model";
import { findCustomerOrder } from "./detail";
import { payMethodUnavailable } from "./pay";
import { verifyOrderPushPayment } from "./pay-push";

function paymentNotFound(): MobileApiError {
  return new MobileApiError(404, "NOT_FOUND", "There is no such payment.");
}

/** A gateway that could not be asked: the app asks again shortly. */
function providerSilent(error: unknown): MobileApiError {
  console.error("A payment provider could not be asked about a Pay now payment:", error);
  return new MobileApiError(503, "SERVICE_UNAVAILABLE", "The payment provider did not answer. Please try again shortly.", {
    headers: { "Retry-After": "5" },
  });
}

/**
 * POST /orders/{id}/pay/verify: how a "Pay now" payment went, recorded on the
 * order when it went through — the same settlement the website's pay link and
 * the gateways' webhooks run (lib/payments/order-pay.ts), so whichever comes
 * first does the work and the other is told it was done.
 *
 * - `card`: the PaymentSheet's PaymentIntent, read back from Stripe; it must
 *   say, in metadata only this server writes, that it pays this order.
 * - `paypal`: the PayPal order this order's Pay now raised (the order's own
 *   reference, never one from the request), captured once approved.
 * - `sslcommerz`: the session this order's Pay now opened (the order's own
 *   `tran_id`), read from SSLCommerz and recorded once it was paid.
 * - `bkash`: the payment this order's Pay now opened (the order's own
 *   `paymentID`), executed once — unless bKash said the payer cancelled.
 * - `paymate`: the payment PayMate's webhook last named for this order's Pay
 *   now session (the order's own reference), recorded once it succeeded;
 *   PENDING until the webhook has named one.
 * - `razorpay`: the Razorpay order this order's Pay now raised — the payment
 *   Checkout handed back (its signature checked) when it came back with one,
 *   else the one Razorpay holds on that order — captured once authorized.
 * - `paystack`, `pesapal`: the transaction this order's Pay now opened (the
 *   order's own reference), read from the gateway and recorded once it was
 *   paid.
 * - `mtn_momo`, `iotec`: the provider asked about the order's own prompt, as
 *   after a mobile-money checkout (`verifyOrderPushPayment`).
 */
export const orderPayVerifyRoute = defineRoute({
  id: "orders.pay.verify",
  method: "POST",
  path: "/orders/{id}/pay/verify",
  auth: "user",
  cache: { kind: "private" },
  // The website's pay confirmation's preset.
  rateLimit: { bucket: "orders:pay-verify", preset: "moderate" },
  demo: "default",
  input: OrderPayVerifyRequest,
  output: OrderPayVerification,
  reasons: { values: ORDER_PAY_REASONS },
  handler: ({ input, params, session, client }) =>
    withRequestScope(async () => {
      if (input.method === "mtn_momo" || input.method === "iotec") {
        const { status, reason } = await verifyOrderPushPayment({
          orderId: params.id,
          method: input.method,
          session,
          client,
        });
        return { status, ...(reason ? { reason } : {}) };
      }
      const order = await findCustomerOrder(params.id, session.user.id);
      const orderId = String(order._id);
      const settings = await getSettings();

      if (input.method === "card") {
        if (!input.paymentIntentId) {
          throw new MobileApiError(400, "VALIDATION_ERROR", "Send the card payment's paymentIntentId.", {
            errors: { paymentIntentId: ["Required for a card payment."] },
          });
        }
        const { secretKey } = resolveStripeCredentials(settings.payment?.stripe);
        if (!isStripeSecretKeyConfigured(secretKey)) throw payMethodUnavailable();
        let intent;
        try {
          intent = await getStripeForSecretKey(secretKey).paymentIntents.retrieve(input.paymentIntentId);
        } catch (error) {
          if ((error as { statusCode?: number })?.statusCode === 404) throw paymentNotFound();
          throw providerSilent(error);
        }
        // The intent must name this order in metadata this server wrote, or
        // any intent id a caller ever saw could be recorded here.
        const metadata = intent.metadata || {};
        if (metadata.kind !== ORDER_PAY_CHECKOUT_KIND || String(metadata.orderId || "") !== orderId) {
          throw paymentNotFound();
        }

        let result;
        try {
          result = await settleOrderPayIntent(intent, settings);
        } catch (error) {
          // The amount or currency did not match what the order owes: nothing
          // was recorded, and the admins have been told about the money.
          if (error instanceof ValidationError) return { status: "FAILED" as const, reason: "NOT_COMPLETED" };
          throw error;
        }
        if (result.settled) {
          if (!result.alreadyPaid) return { status: "PAID" as const };
          // Paid already: by this very payment (Stripe's webhook first), or by
          // another one meanwhile — then this charge has been sent back.
          const recorded = await Order.findById(orderId)
            .select("paymentId codBalancePayment.paymentId")
            .lean<{ paymentId?: string; codBalancePayment?: { paymentId?: string } | null } | null>();
          // The rest of a cash-on-delivery advance order is recorded beside the advance.
          return recorded?.paymentId === intent.id || recorded?.codBalancePayment?.paymentId === intent.id
            ? { status: "PAID" as const }
            : { status: "PAID" as const, reason: "DUPLICATE_REFUNDED" };
        }
        // Not charged: a card the bank refused, or none tried yet.
        if (intent.status === "requires_payment_method" || intent.status === "canceled") {
          return { status: "FAILED" as const, reason: intent.last_payment_error ? "DECLINED" : "NOT_COMPLETED" };
        }
        if (result.reason === "not_succeeded") return { status: "PENDING" as const };
        return { status: "FAILED" as const, reason: "NOT_COMPLETED" };
      }

      if (input.method === "bkash") {
        if (isPayLinkPaymentRecorded(order)) return { status: "PAID" as const };
        const paymentID = order.payLinkBkashPaymentId;
        if (!paymentID) throw paymentNotFound();
        const returned = input.returnParams || {};
        if (returned.status === "cancel") return { status: "CANCELLED" as const, reason: "PAYER_CANCELLED" };
        if (returned.status === "failure") return { status: "FAILED" as const, reason: "DECLINED" };
        try {
          const result = await settleOrderPayFromBkash({
            paymentID,
            mode: "execute",
            settings,
            sessionUserId: session.user.id,
          });
          if (result.notOurs) throw paymentNotFound();
          return { status: "PAID" as const };
        } catch (error) {
          if (error instanceof ValidationError) {
            if (error.message === CANCELLED_BEFORE_CAPTURE) {
              return { status: "CANCELLED" as const, reason: "ORDER_CANCELLED" };
            }
            if (error.message.startsWith("bKash payment not completed")) {
              return /cancel|fail|expire|declin/i.test(error.message)
                ? { status: "FAILED" as const, reason: "DECLINED" }
                : { status: "PENDING" as const };
            }
            console.error("A Pay now bKash payment could not be settled:", error);
            return { status: "FAILED" as const, reason: "NOT_COMPLETED" };
          }
          if (error instanceof ApiError || error instanceof MobileApiError) throw error;
          throw providerSilent(error);
        }
      }

      if (input.method === "paymate") {
        if (isPayLinkPaymentRecorded(order)) return { status: "PAID" as const };
        const tranId = order.payLinkPaymateTranId;
        if (!tranId) throw paymentNotFound();
        const returned = input.returnParams || {};
        let result;
        try {
          result = await settleOrderPayFromPaymate({
            tranId,
            settings,
            sessionUserId: session.user.id,
          });
        } catch (error) {
          if (error instanceof ValidationError) {
            if (error.message === CANCELLED_BEFORE_CAPTURE) {
              return { status: "CANCELLED" as const, reason: "ORDER_CANCELLED" };
            }
            console.error("A Pay now PayMate payment could not be settled:", error);
            return { status: "FAILED" as const, reason: "NOT_COMPLETED" };
          }
          if (error instanceof ApiError) throw error;
          throw providerSilent(error);
        }
        if (result.notOurs) throw paymentNotFound();
        if (result.state === "paid") return { status: "PAID" as const };
        if (result.state === "failed") {
          return result.status === "cancelled"
            ? { status: "CANCELLED" as const, reason: "PAYER_CANCELLED" }
            : { status: "FAILED" as const, reason: "DECLINED" };
        }
        // No payment named yet: the payer gave up at PayMate, or its webhook
        // is still on its way.
        return returned.status === "cancelled"
          ? { status: "CANCELLED" as const, reason: "PAYER_CANCELLED" }
          : { status: "PENDING" as const };
      }

      if (input.method === "razorpay" || input.method === "paystack" || input.method === "pesapal") {
        if (isPayLinkPaymentRecorded(order)) return { status: "PAID" as const };
        const refs = order as unknown as {
          payLinkRazorpayOrderId?: string;
          payLinkPaystackReference?: string;
          payLinkPesapalMerchantReference?: string;
        };
        const returned = input.returnParams || {};
        let result;
        try {
          if (input.method === "razorpay") {
            const razorpayOrderId = refs.payLinkRazorpayOrderId;
            if (!razorpayOrderId) throw paymentNotFound();
            // Checkout's fields only beside our own Razorpay order.
            const signed = returned.razorpay_order_id === razorpayOrderId && returned.razorpay_payment_id;
            result = await settleOrderPayFromRazorpay({
              razorpayOrderId,
              ...(signed
                ? {
                    razorpayPaymentId: returned.razorpay_payment_id,
                    razorpaySignature: returned.razorpay_signature,
                  }
                : {}),
              settings,
              sessionUserId: session.user.id,
            });
          } else if (input.method === "paystack") {
            const reference = refs.payLinkPaystackReference;
            if (!reference) throw paymentNotFound();
            result = await settleOrderPayFromPaystack({
              reference,
              settings,
              sessionUserId: session.user.id,
            });
          } else {
            const merchantReference = refs.payLinkPesapalMerchantReference;
            if (!merchantReference) throw paymentNotFound();
            // The tracking id only beside our own reference.
            const trackingId =
              returned.OrderMerchantReference === merchantReference ? returned.OrderTrackingId : undefined;
            result = await settleOrderPayFromPesapal({
              merchantReference,
              ...(trackingId ? { orderTrackingId: trackingId } : {}),
              settings,
              sessionUserId: session.user.id,
            });
          }
        } catch (error) {
          if (error instanceof ValidationError) {
            if (error.message === CANCELLED_BEFORE_CAPTURE) {
              return { status: "CANCELLED" as const, reason: "ORDER_CANCELLED" };
            }
            console.error(`A Pay now ${input.method} payment could not be settled:`, error);
            return { status: "FAILED" as const, reason: "NOT_COMPLETED" };
          }
          if (error instanceof ApiError || error instanceof MobileApiError) throw error;
          throw providerSilent(error);
        }
        if (result.notOurs) throw paymentNotFound();
        if (result.state === "paid") return { status: "PAID" as const };
        if (result.state === "failed") return { status: "FAILED" as const, reason: "DECLINED" };
        return returned.status === "cancel"
          ? { status: "CANCELLED" as const, reason: "PAYER_CANCELLED" }
          : { status: "PENDING" as const };
      }

      if (input.method === "sslcommerz") {
        if (isPayLinkPaymentRecorded(order)) return { status: "PAID" as const };
        const tranId = order.payLinkSslcommerzTranId;
        if (!tranId) throw paymentNotFound();
        const returned = input.returnParams || {};
        // The validation id only beside our own tran_id.
        const valId = returned.tran_id === tranId ? returned.val_id : undefined;
        let result;
        try {
          result = await settleOrderPayFromSslcommerz({
            tranId,
            valId: valId || undefined,
            settings,
            sessionUserId: session.user.id,
          });
        } catch (error) {
          if (error instanceof ValidationError) {
            if (error.message === CANCELLED_BEFORE_CAPTURE) {
              return { status: "CANCELLED" as const, reason: "ORDER_CANCELLED" };
            }
            console.error("A Pay now SSLCommerz payment could not be settled:", error);
            return { status: "FAILED" as const, reason: "NOT_COMPLETED" };
          }
          if (error instanceof ApiError) throw error;
          throw providerSilent(error);
        }
        if (result.notOurs) throw paymentNotFound();
        if (result.state === "paid") return { status: "PAID" as const };
        if (result.state === "failed") {
          return returned.status === "cancel" && result.status === "CANCELLED"
            ? { status: "CANCELLED" as const, reason: "PAYER_CANCELLED" }
            : { status: "FAILED" as const, reason: "DECLINED" };
        }
        return { status: "PENDING" as const };
      }

      // PayPal: the approval this order's Pay now raised.
      const paypalOrderId = (order as unknown as { payLinkPaypalOrderId?: string }).payLinkPaypalOrderId;
      if (isPayLinkPaymentRecorded(order)) return { status: "PAID" as const };
      if (!paypalOrderId) throw paymentNotFound();
      let creds;
      try {
        creds = payPalCheckoutCredentials(settings);
      } catch {
        throw payMethodUnavailable();
      }
      let state: string;
      try {
        state = await readPayPalCheckoutState({ paypalOrderId, creds });
      } catch (error) {
        throw providerSilent(error);
      }
      if (state === "VOIDED" || state === "NOT_FOUND") return { status: "FAILED" as const, reason: "EXPIRED" };
      if (state !== "APPROVED" && state !== "COMPLETED") {
        return input.returnParams?.status === "cancel"
          ? { status: "CANCELLED" as const, reason: "PAYER_CANCELLED" }
          : { status: "PENDING" as const };
      }
      try {
        await settleOrderPayFromPayPal({
          paypalOrderId,
          settings,
          sessionUserId: session.user.id,
          customerEmail: session.user.email || undefined,
        });
        return { status: "PAID" as const };
      } catch (error) {
        if (error instanceof ValidationError) {
          if (error.message === CANCELLED_BEFORE_CAPTURE) {
            return { status: "CANCELLED" as const, reason: "ORDER_CANCELLED" };
          }
          // PayPal holds the capture under review: its webhook records it later.
          if (error.message.startsWith("PayPal payment not completed yet")) return { status: "PENDING" as const };
          console.error("A Pay now PayPal payment could not be settled:", error);
          return { status: "FAILED" as const, reason: "NOT_COMPLETED" };
        }
        if (error instanceof ApiError) throw error;
        throw providerSilent(error);
      }
    }),
});
