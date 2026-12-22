import { NextResponse } from "next/server";
import { codAdvanceReceiptForOrder } from "@/lib/payments/cod-advance-receipt";
import { Order } from "@/models";
import { getSettings } from "@/models/settings.model";
import { checkPesapalPayment } from "@/lib/payments/pesapal-verify";
import { findAttemptByGatewayRef } from "@/lib/payments/finalize-attempt";
import { isPlatformPaymentReference } from "@/models/platformPayment.model";
import {
  findPlatformPaymentByReference,
  verifyPlatformPayment,
} from "@/lib/payments/platform-payments";
import {
  SHOPPING_ADDRESS_ALLOWANCE,
  rateLimitByIP,
  rateLimitBySession,
  rateLimitByUser,
} from "@/lib/api/rate-limit-middleware";
import { ValidationError } from "@/lib/api/errors";
import { withApi } from "@/lib/api/handler";
import * as z from "zod";
import { validateBody } from "@/lib/api/validate";

const PesapalVerifySchema = z.object({
  orderTrackingId: z.string().max(500).optional(),
  merchantReference: z.string().max(500).optional(),
});

export const POST = withApi(
  { auth: "optional" },
  async ({ request, session }) => {
    const cartSessionId = request.cookies?.get("cart_session")?.value;

    // The success page polls this route while Pesapal settles, and a shopper
    // may check out more than once in a 15-minute window, so "moderate" (20
    // per 15 min) is too tight for a status poll.
    if (session?.user?.id) {
      await rateLimitByUser(
        request,
        session.user.id,
        "payments:pesapal-verify",
        "lenient",
        session.user.role,
      );
    } else if (cartSessionId) {
      await rateLimitBySession(
        request,
        cartSessionId,
        "payments:pesapal-verify",
        "lenient",
        SHOPPING_ADDRESS_ALLOWANCE,
      );
    } else {
      await rateLimitByIP(request, "lenient");
    }

    const body = await validateBody(request, PesapalVerifySchema);
    const orderTrackingId = String(body?.orderTrackingId || "").trim();
    const merchantReference = String(body?.merchantReference || "").trim();
    if (orderTrackingId.length > 100 || merchantReference.length > 100) {
      throw new ValidationError("Invalid Pesapal reference");
    }
    // Pesapal appends OrderTrackingId to the callback, but our own callback URL
    // carries only the merchant reference, so either identifier locates the
    // order (the tracking id is then read back from the order itself).
    if (!orderTrackingId && !merchantReference) {
      throw new ValidationError("Pesapal order tracking ID is required");
    }

    // Vendor→platform payments (boosts, subscriptions) share the gateway;
    // their prefix-marked merchant references never exist on an Order.
    if (isPlatformPaymentReference(merchantReference)) {
      const platformPayment =
        await findPlatformPaymentByReference(merchantReference);
      if (!platformPayment) {
        throw new ValidationError("Unknown Pesapal reference");
      }
      const settings = await getSettings();
      const { paid } = await verifyPlatformPayment(platformPayment, settings);
      return NextResponse.json({
        success: true,
        data: { platformPayment: true, paid },
      });
    }

    const settings = await getSettings();

    // A Pay now payment (lib/payments/order-pay.ts): our own reference,
    // settled on the order it pays — the rest of a cash-on-delivery order
    // sold with an advance among them.
    if (merchantReference) {
      const { settleOrderPayFromPesapal } = await import("@/lib/payments/order-pay");
      const payLink = await settleOrderPayFromPesapal({
        merchantReference,
        orderTrackingId: orderTrackingId || undefined,
        settings,
        sessionUserId: session?.user?.id,
      });
      if (!payLink.notOurs) {
        return NextResponse.json({
          success: true,
          data: {
            payLink: true,
            status: payLink.state === "paid" ? "completed" : payLink.status,
            orderId: payLink.orderId,
            orderNumber: payLink.orderNumber,
            alreadyPaid: payLink.alreadyPaid,
          },
        });
      }
    }

    // The order the payment was submitted for — or, on a gateway switched
    // over to checkout attempts (and always for a cash-on-delivery advance,
    // whose order is written only once the money is in), the attempt that
    // stands in for it until then. By the reference alone: an advance order
    // is `cod`, not `pesapal`, and the reference names one payment.
    const orderQuery: Record<string, unknown> = orderTrackingId
      ? { pesapalOrderTrackingId: orderTrackingId }
      : { pesapalMerchantReference: merchantReference };
    if (session?.user?.id) orderQuery.customerId = session.user.id;

    const order = await Order.findOne(orderQuery).select(
      "_id orderNumber pesapalOrderTrackingId pesapalMerchantReference",
    );
    const attempt = order
      ? null
      : await findAttemptByGatewayRef(
          orderTrackingId ? "pesapalOrderTrackingId" : "pesapalMerchantReference",
          orderTrackingId || merchantReference,
        );
    const recorded = order
      ? {
          id: String(order._id),
          orderNumber: order.orderNumber || "",
          orderTrackingId: String(order.pesapalOrderTrackingId || ""),
          merchantReference: order.pesapalMerchantReference,
        }
      : attempt
        ? {
            id: String(attempt.finalize?.orderId || attempt._id),
            orderNumber: String(attempt.finalize?.orderNumber || ""),
            orderTrackingId: String(attempt.gateway?.pesapalOrderTrackingId || ""),
            merchantReference: attempt.gateway?.pesapalMerchantReference
              ? String(attempt.gateway.pesapalMerchantReference)
              : undefined,
          }
        : null;
    if (!recorded) {
      throw new ValidationError("Order not found for Pesapal transaction");
    }

    if (
      merchantReference &&
      merchantReference !== recorded.merchantReference
    ) {
      throw new ValidationError("Pesapal merchant reference mismatch");
    }

    const resolvedOrderTrackingId = orderTrackingId || recorded.orderTrackingId;
    if (!resolvedOrderTrackingId) {
      throw new ValidationError("Order not found for Pesapal transaction");
    }

    // Pesapal's word on it, held to the order's merchant reference (a
    // reversal is walked back) — see lib/payments/pesapal-verify.ts.
    const check = await checkPesapalPayment({
      orderTrackingId: resolvedOrderTrackingId,
      recordedMerchantReference: recorded.merchantReference,
      merchantReference: merchantReference || undefined,
      settings,
      sessionUserId: session?.user?.id,
      cartSessionId,
      customerEmail: session?.user?.email,
    });
    const status = check.state;
    if (status !== "completed") {
      return NextResponse.json({
        success: true,
        data: {
          status,
          ...(order || attempt?.finalize?.orderId
            ? { orderId: recorded.id, orderNumber: recorded.orderNumber }
            : {}),
        },
      });
    }

    const result = await check.settle();
    // A cash-on-delivery advance: what is left for the courier.
    const codAdvance = await codAdvanceReceiptForOrder(result.orderId);

    return NextResponse.json({
      success: true,
      data: {
        status,
        orderId: result.orderId,
        orderNumber: result.orderNumber,
        alreadyPaid: result.alreadyPaid,
        ...(codAdvance ? { codAdvance } : {}),
      },
    });
  },
);
