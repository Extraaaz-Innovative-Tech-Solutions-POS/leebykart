import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { ValidationError } from "@/lib/api/errors";
import { appUrlForRequest } from "@/lib/app-url";
import { defaultLocale, isValidLocale } from "@/config/i18n.config";
import { readOrderPayToken } from "@/lib/payments/preorder-balance-link";
import { createOrderPaySslcommerzSession } from "@/lib/payments/order-pay";
import { buildGatewayReturnUrl } from "@/lib/payments/gateway-return-bridge";
import {
  SSLCOMMERZ_ORDER_PAY_PARAM,
  SSLCOMMERZ_RETURN_PATH,
} from "@/lib/payments/sslcommerz-return";

const BodySchema = z.object({
  locale: z.string().max(10).optional(),
  /** The signed pay link, for a caller with no session — see that route. */
  accessToken: z.string().max(300).optional(),
});

/**
 * POST /api/orders/[id]/pay/sslcommerz
 *
 * Start paying an unpaid order with SSLCommerz. Returns the session's page the
 * card sends the shopper to; SSLCommerz posts them back through the return
 * bridge to where they started, whose verify call (and the IPN) record it.
 *
 * The return address is built here from the request and the order, never taken
 * from the body, as the PayPal route builds its own.
 */
export const POST = withApi<{ id: string }>(
  {
    auth: "optional",
    rateLimit: { action: "orders:pay:sslcommerz", preset: "moderate" },
  },
  async ({ request, params, session }) => {
    const { locale, accessToken } = await validateBody(request, BodySchema);

    const viaAccessLink = readOrderPayToken(accessToken) === params.id;
    if (!viaAccessLink && !session?.user?.id) {
      throw new ValidationError("Order not found");
    }

    // The locale lands in a URL path, so only a locale the app actually has
    // may be written into it.
    const activeLocale = locale && isValidLocale(locale) ? locale : defaultLocale;
    const origin = appUrlForRequest(request);
    const back = `${
      viaAccessLink
        ? `${origin}/${activeLocale}/order/pay/${encodeURIComponent(String(accessToken))}`
        : `${origin}/${activeLocale}/account/orders/${encodeURIComponent(params.id)}`
    }?${SSLCOMMERZ_ORDER_PAY_PARAM}=return`;
    const returnUrl = (outcome: "success" | "failed" | "cancelled") =>
      buildGatewayReturnUrl({
        bridgePath: SSLCOMMERZ_RETURN_PATH,
        successUrl: back,
        failureUrl: back,
        outcome,
      });

    const result = await createOrderPaySslcommerzSession({
      orderId: params.id,
      customerId: viaAccessLink ? undefined : session?.user?.id,
      viaAccessLink,
      returnUrls: {
        success: returnUrl("success"),
        fail: returnUrl("failed"),
        cancel: returnUrl("cancelled"),
      },
    });
    return successResponse(result);
  },
);
