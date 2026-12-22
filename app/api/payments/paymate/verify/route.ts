import { NextResponse } from "next/server";
import { codAdvanceReceiptForOrder } from "@/lib/payments/cod-advance-receipt";
import { connectDB } from "@/lib/db";
import { getSettings } from "@/models/settings.model";
import {
  assertPaymateEnabled,
  checkPaymatePayment,
} from "@/lib/payments/paymate-verify";
import { findPaymateCheckout } from "@/lib/payments/paymate-orders";
import { paymateTranIdKind } from "@/lib/payments/paymate";
import { settleOrderPayFromPaymate } from "@/lib/payments/order-pay";
import { settlePreorderBalanceFromPaymate } from "@/lib/payments/preorder-balance-paymate";
import { PAYMATE_TRAN_ID_PATTERN } from "@/lib/payments/paymate-return";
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

const PaymateVerifySchema = z.object({
  tranId: z.string().max(30),
});

/**
 * POST /api/payments/paymate/verify — the success page's check, with the
 * shopper's cookies, after the return bridge brought them back.
 *
 * PayMate finds nothing by our reference: only its webhook says which payment
 * a reference got. So this reads the payment the webhook last named (never
 * one the request names), and answers `pending` until a webhook has named
 * one — the page keeps asking, and the webhook usually lands within seconds.
 */
export const POST = withApi(
  { auth: "optional" },
  async ({ request, session }) => {
    const cartSessionId = request.cookies?.get("cart_session")?.value;

    if (session?.user?.id) {
      await rateLimitByUser(
        request,
        session.user.id,
        "payments:paymate-verify",
        "lenient",
        session.user.role,
      );
    } else if (cartSessionId) {
      await rateLimitBySession(
        request,
        cartSessionId,
        "payments:paymate-verify",
        "lenient",
        SHOPPING_ADDRESS_ALLOWANCE,
      );
    } else {
      await rateLimitByIP(request, "lenient");
    }

    const body = await validateBody(request, PaymateVerifySchema);
    const tranId = String(body.tranId || "").trim();
    if (!PAYMATE_TRAN_ID_PATTERN.test(tranId)) {
      throw new ValidationError("Invalid PayMate reference");
    }

    await connectDB();
    const settings = await getSettings();
    assertPaymateEnabled(settings);

    // A Pay now session (`pml-`): the order already exists, and the money is
    // recorded on it whoever pays — the signed link is how a guest got here.
    if (paymateTranIdKind(tranId) === "pay_link") {
      const result = await settleOrderPayFromPaymate({
        tranId,
        settings,
        sessionUserId: session?.user?.id,
      });
      if (result.notOurs) {
        throw new ValidationError("Order not found for PayMate payment");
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

    // A pre-order balance session (`pmb-`): the order is paid in part already,
    // and this is the rest of it.
    if (paymateTranIdKind(tranId) === "preorder_balance") {
      const result = await settlePreorderBalanceFromPaymate({ tranId, settings });
      if (result.reason === "not_a_balance_order") {
        throw new ValidationError("Order not found for PayMate payment");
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

    const record = await findPaymateCheckout(tranId, {
      customerId: session?.user?.id,
    });
    if (!record) {
      throw new ValidationError("Order not found for PayMate payment");
    }

    if (!record.paymentId) {
      return NextResponse.json({
        success: true,
        data: {
          status: "pending",
          orderId: record.orderId,
          orderNumber: record.orderNumber || undefined,
        },
      });
    }

    const check = await checkPaymatePayment({
      tranId,
      paymentId: record.paymentId,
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
