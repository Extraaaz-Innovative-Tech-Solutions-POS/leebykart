import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { ValidationError } from "@/lib/api/errors";
import { appUrlForRequest } from "@/lib/app-url";
import { defaultLocale, isValidLocale } from "@/config/i18n.config";
import { readOrderPayToken } from "@/lib/payments/preorder-balance-link";
import { createOrderPayBkashPayment } from "@/lib/payments/order-pay";
import { buildGatewayReturnUrl } from "@/lib/payments/gateway-return-bridge";
import {
  BKASH_CALLBACK_PATH,
  BKASH_ORDER_PAY_PARAM,
} from "@/lib/payments/bkash-return";

const BodySchema = z.object({
  locale: z.string().max(10).optional(),
  /** The signed pay link, for a caller with no session — see that route. */
  accessToken: z.string().max(300).optional(),
});

/**
 * POST /api/orders/[id]/pay/bkash
 *
 * Start paying an unpaid order with bKash. Returns bKash's page; bKash sends
 * the shopper back through the callback bridge to where they started, whose
 * verify call executes the payment. The return address is built here from the
 * request and the order, never taken from the body, as the PayPal route's is.
 */
export const POST = withApi<{ id: string }>(
  {
    auth: "optional",
    rateLimit: { action: "orders:pay:bkash", preset: "moderate" },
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
    }?${BKASH_ORDER_PAY_PARAM}=return`;

    const result = await createOrderPayBkashPayment({
      orderId: params.id,
      customerId: viaAccessLink ? undefined : session?.user?.id,
      viaAccessLink,
      callbackUrl: buildGatewayReturnUrl({
        bridgePath: BKASH_CALLBACK_PATH,
        successUrl: back,
        failureUrl: back,
      }),
    });
    return successResponse(result);
  },
);
