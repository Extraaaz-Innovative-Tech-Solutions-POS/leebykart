import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { ValidationError } from "@/lib/api/errors";
import { appUrlForRequest } from "@/lib/app-url";
import { defaultLocale, isValidLocale } from "@/config/i18n.config";
import { readPreorderBalanceToken } from "@/lib/payments/preorder-balance-link";
import { createPreorderBalanceBkashPayment } from "@/lib/payments/preorder-balance-bkash";
import { buildGatewayReturnUrl } from "@/lib/payments/gateway-return-bridge";
import {
  BKASH_BALANCE_PARAM,
  BKASH_CALLBACK_PATH,
} from "@/lib/payments/bkash-return";

const BodySchema = z.object({
  locale: z.string().max(10).optional(),
  /** The signed balance link, for a caller with no session — see that route. */
  accessToken: z.string().max(200).optional(),
});

/**
 * POST /api/orders/[id]/preorder-balance/bkash
 *
 * Start paying a pre-order balance with bKash. Returns bKash's page; bKash
 * sends the shopper back through the callback bridge to where they started,
 * whose verify call executes the payment. The same two ways in as the card
 * balance route, and the return address is built here, never from the body.
 */
export const POST = withApi<{ id: string }>(
  {
    auth: "optional",
    rateLimit: { action: "orders:preorder-balance:bkash", preset: "moderate" },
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
    }?${BKASH_BALANCE_PARAM}=return`;

    const result = await createPreorderBalanceBkashPayment({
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
