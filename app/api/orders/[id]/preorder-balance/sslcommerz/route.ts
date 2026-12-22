import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { ValidationError } from "@/lib/api/errors";
import { appUrlForRequest } from "@/lib/app-url";
import { defaultLocale, isValidLocale } from "@/config/i18n.config";
import { readPreorderBalanceToken } from "@/lib/payments/preorder-balance-link";
import { createPreorderBalanceSslcommerzSession } from "@/lib/payments/preorder-balance-sslcommerz";
import { buildGatewayReturnUrl } from "@/lib/payments/gateway-return-bridge";
import {
  SSLCOMMERZ_BALANCE_PARAM,
  SSLCOMMERZ_RETURN_PATH,
} from "@/lib/payments/sslcommerz-return";

const BodySchema = z.object({
  locale: z.string().max(10).optional(),
  /** The signed balance link, for a caller with no session — see that route. */
  accessToken: z.string().max(200).optional(),
});

/**
 * POST /api/orders/[id]/preorder-balance/sslcommerz
 *
 * Start paying a pre-order balance with SSLCommerz. Returns the session's page
 * the card sends the shopper to; SSLCommerz posts them back through the return
 * bridge to where they started, whose verify call (and the IPN) record it.
 *
 * The same two ways in as the card balance route — the signed-in owner, or a
 * holder of the signed link — and the return address is built here from the
 * request and the order, never taken from the body, as the PayPal route's is.
 */
export const POST = withApi<{ id: string }>(
  {
    auth: "optional",
    rateLimit: { action: "orders:preorder-balance:sslcommerz", preset: "moderate" },
  },
  async ({ request, params, session }) => {
    const { locale, accessToken } = await validateBody(request, BodySchema);

    const viaAccessLink = readPreorderBalanceToken(accessToken) === params.id;
    if (!viaAccessLink && !session?.user?.id) {
      throw new ValidationError("Order not found");
    }

    // The locale lands in a URL path, so only a locale the app actually has
    // may be written into it.
    const activeLocale = locale && isValidLocale(locale) ? locale : defaultLocale;
    const origin = appUrlForRequest(request);
    const back = `${
      viaAccessLink
        ? `${origin}/${activeLocale}/pre-order/balance/${encodeURIComponent(String(accessToken))}`
        : `${origin}/${activeLocale}/account/orders/${encodeURIComponent(params.id)}`
    }?${SSLCOMMERZ_BALANCE_PARAM}=return`;
    const returnUrl = (outcome: "success" | "failed" | "cancelled") =>
      buildGatewayReturnUrl({
        bridgePath: SSLCOMMERZ_RETURN_PATH,
        successUrl: back,
        failureUrl: back,
        outcome,
      });

    const result = await createPreorderBalanceSslcommerzSession({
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
