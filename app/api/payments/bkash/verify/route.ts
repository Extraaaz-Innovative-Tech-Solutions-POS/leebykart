import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { getSettings } from "@/models/settings.model";
import { codAdvanceReceiptForOrder } from "@/lib/payments/cod-advance-receipt";
import {
  assertBkashEnabled,
  bkashNotCompletedState,
  checkBkashPayment,
  isBkashNotCompleted,
} from "@/lib/payments/bkash-verify";
import { settleOrderPayFromBkash } from "@/lib/payments/order-pay";
import { settlePreorderBalanceFromBkash } from "@/lib/payments/preorder-balance-bkash";
import {
  findBkashCheckout,
  recordBkashFailure,
} from "@/lib/payments/bkash-orders";
import { BKASH_PAYMENT_ID_PATTERN } from "@/lib/payments/bkash-return";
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

const BkashVerifySchema = z.object({
  paymentId: z.string().max(64),
});

/**
 * POST /api/payments/bkash/verify — the success page's check, with the
 * shopper's cookies, after the callback bridge brought them back.
 *
 * The checkout (attempt or order) behind the `paymentID` is found FIRST, in
 * the shopper's scope, and only then is the payment executed — through the
 * finalizer, which never executes one for a cancelled order or a closed
 * attempt. The neighbour app executed first and looked for the order after.
 */
export const POST = withApi(
  { auth: "optional" },
  async ({ request, session }) => {
    const cartSessionId = request.cookies?.get("cart_session")?.value;

    // Polled by the success page, as Pesapal's and SSLCommerz's are.
    if (session?.user?.id) {
      await rateLimitByUser(
        request,
        session.user.id,
        "payments:bkash-verify",
        "lenient",
        session.user.role,
      );
    } else if (cartSessionId) {
      await rateLimitBySession(
        request,
        cartSessionId,
        "payments:bkash-verify",
        "lenient",
        SHOPPING_ADDRESS_ALLOWANCE,
      );
    } else {
      await rateLimitByIP(request, "lenient");
    }

    const body = await validateBody(request, BkashVerifySchema);
    const paymentID = String(body.paymentId || "").trim();
    if (!BKASH_PAYMENT_ID_PATTERN.test(paymentID)) {
      throw new ValidationError("Invalid bKash payment");
    }

    await connectDB();
    const settings = await getSettings();
    assertBkashEnabled(settings);

    // A Pay now payment: the order exists already, and the money is recorded
    // on it whoever pays — the signed link is how a guest got here.
    try {
      const payLink = await settleOrderPayFromBkash({
        paymentID,
        mode: "execute",
        settings,
        sessionUserId: session?.user?.id,
      });
      if (!payLink.notOurs) {
        return NextResponse.json({
          success: true,
          data: {
            payLink: true,
            status: "completed",
            orderId: payLink.orderId,
            orderNumber: payLink.orderNumber,
            alreadyPaid: payLink.alreadyPaid,
          },
        });
      }
    } catch (error) {
      if (isBkashNotCompleted(error)) {
        return NextResponse.json({
          success: true,
          data: { payLink: true, status: bkashNotCompletedState(error) },
        });
      }
      throw error;
    }

    // A pre-order balance: the order is paid in part already. Never executed
    // for a balance no longer owed.
    const balance = await settlePreorderBalanceFromBkash({
      paymentID,
      mode: "execute",
      settings,
    });
    if (balance.reason !== "not_a_balance_order") {
      return NextResponse.json({
        success: true,
        data: {
          preorderBalance: true,
          status: balance.state,
          settled: balance.settled,
          alreadySettled: Boolean(balance.alreadySettled),
          reason: balance.reason,
          orderId: balance.orderId,
          orderNumber: balance.orderNumber,
        },
      });
    }

    const record = await findBkashCheckout(
      { paymentID },
      { customerId: session?.user?.id },
    );
    if (!record) {
      throw new ValidationError("Order not found for bKash payment");
    }
    const recordFields = {
      orderId: record.orderId,
      orderNumber: record.orderNumber || undefined,
    };

    const check = await checkBkashPayment({
      paymentID,
      settings,
      sessionUserId: session?.user?.id,
      cartSessionId,
      customerEmail: session?.user?.email,
    });
    if (check.state === "failed") {
      await recordBkashFailure({ record, payment: check.payment, source: "return" });
      return NextResponse.json({
        success: true,
        data: { status: check.state, ...recordFields },
      });
    }

    try {
      const result = await check.settle();
      // A cash-on-delivery advance: what is left for the courier.
      const codAdvance = await codAdvanceReceiptForOrder(result.orderId);
      return NextResponse.json({
        success: true,
        data: {
          status: "completed",
          orderId: result.orderId,
          orderNumber: result.orderNumber,
          alreadyPaid: result.alreadyPaid,
          ...(codAdvance ? { codAdvance } : {}),
        },
      });
    } catch (error) {
      // Not approved by the payer (yet): nothing was taken.
      if (isBkashNotCompleted(error)) {
        return NextResponse.json({
          success: true,
          data: { status: "pending", ...recordFields },
        });
      }
      throw error;
    }
  },
);
