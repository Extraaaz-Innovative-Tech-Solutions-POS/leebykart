import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { getSettings } from "@/models/settings.model";
import { codAdvanceReceiptForOrder } from "@/lib/payments/cod-advance-receipt";
import {
  assertSslcommerzEnabled,
  checkSslcommerzPayment,
} from "@/lib/payments/sslcommerz-verify";
import { findSslcommerzCheckout } from "@/lib/payments/sslcommerz-orders";
import { sslcommerzTranIdKind } from "@/lib/payments/sslcommerz";
import { settleOrderPayFromSslcommerz } from "@/lib/payments/order-pay";
import { settlePreorderBalanceFromSslcommerz } from "@/lib/payments/preorder-balance-sslcommerz";
import {
  SSLCOMMERZ_TRAN_ID_PATTERN,
  SSLCOMMERZ_VAL_ID_PATTERN,
} from "@/lib/payments/sslcommerz-return";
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

const SslcommerzVerifySchema = z.object({
  tranId: z.string().max(30),
  valId: z.string().max(64).optional(),
});

/**
 * POST /api/payments/sslcommerz/verify — the success page's check, with the
 * shopper's cookies, after the return bridge brought them back.
 *
 * Finds the checkout (attempt or order) behind our `tran_id`, in the shopper's
 * scope, asks SSLCommerz where the payment stands, and settles it when
 * SSLCommerz says it was taken. Answers the state either way, so the page can
 * keep polling a payment SSLCommerz has not finished.
 */
export const POST = withApi(
  { auth: "optional" },
  async ({ request, session }) => {
    const cartSessionId = request.cookies?.get("cart_session")?.value;

    // The success page polls this route while SSLCommerz settles, and a
    // shopper may check out more than once in a 15-minute window, so the
    // status poll gets "lenient", as Pesapal's does.
    if (session?.user?.id) {
      await rateLimitByUser(
        request,
        session.user.id,
        "payments:sslcommerz-verify",
        "lenient",
        session.user.role,
      );
    } else if (cartSessionId) {
      await rateLimitBySession(
        request,
        cartSessionId,
        "payments:sslcommerz-verify",
        "lenient",
        SHOPPING_ADDRESS_ALLOWANCE,
      );
    } else {
      await rateLimitByIP(request, "lenient");
    }

    const body = await validateBody(request, SslcommerzVerifySchema);
    const tranId = String(body.tranId || "").trim();
    const valId = String(body.valId || "").trim();
    if (
      !SSLCOMMERZ_TRAN_ID_PATTERN.test(tranId) ||
      (valId && !SSLCOMMERZ_VAL_ID_PATTERN.test(valId))
    ) {
      throw new ValidationError("Invalid SSLCommerz reference");
    }

    await connectDB();
    const settings = await getSettings();
    assertSslcommerzEnabled(settings);

    // A Pay now session (`slp-`): the order already exists, and the money is
    // recorded on it whoever pays — the signed link is how a guest got here.
    if (sslcommerzTranIdKind(tranId) === "pay_link") {
      const result = await settleOrderPayFromSslcommerz({
        tranId,
        valId: valId || undefined,
        settings,
        sessionUserId: session?.user?.id,
      });
      if (result.notOurs) {
        throw new ValidationError("Order not found for SSLCommerz transaction");
      }
      return NextResponse.json({
        success: true,
        data: {
          payLink: true,
          status: result.state,
          orderId: result.orderId,
          orderNumber: result.orderNumber,
          alreadyPaid: result.alreadyPaid,
        },
      });
    }

    // A pre-order balance session (`slb-`): the order is paid in part already,
    // and this is the rest of it.
    if (sslcommerzTranIdKind(tranId) === "preorder_balance") {
      const result = await settlePreorderBalanceFromSslcommerz({
        tranId,
        valId: valId || undefined,
        settings,
      });
      if (result.reason === "not_a_balance_order") {
        throw new ValidationError("Order not found for SSLCommerz transaction");
      }
      return NextResponse.json({
        success: true,
        data: {
          preorderBalance: true,
          status: result.state,
          settled: result.settled,
          alreadySettled: Boolean(result.alreadySettled),
          reason: result.reason,
          orderId: result.orderId,
          orderNumber: result.orderNumber,
        },
      });
    }

    const record = await findSslcommerzCheckout(tranId, {
      customerId: session?.user?.id,
    });
    if (!record) {
      throw new ValidationError("Order not found for SSLCommerz transaction");
    }

    const check = await checkSslcommerzPayment({
      tranId,
      valId: valId || undefined,
      settings,
      sessionUserId: session?.user?.id,
      cartSessionId,
      customerEmail: session?.user?.email,
    });
    if (check.state !== "paid") {
      return NextResponse.json({
        success: true,
        data: {
          status: check.state,
          orderId: record.orderId,
          orderNumber: record.orderNumber || undefined,
        },
      });
    }

    const result = await check.settle();
    // A cash-on-delivery advance: what is left for the courier.
    const codAdvance = await codAdvanceReceiptForOrder(result.orderId);
    return NextResponse.json({
      success: true,
      data: {
        status: check.state,
        orderId: result.orderId,
        orderNumber: result.orderNumber,
        alreadyPaid: result.alreadyPaid,
        ...(codAdvance ? { codAdvance } : {}),
      },
    });
  },
);
