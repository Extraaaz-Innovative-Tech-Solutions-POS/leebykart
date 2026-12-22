import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { ValidationError } from "@/lib/api/errors";
import { appUrlForRequest } from "@/lib/app-url";
import { defaultLocale, isValidLocale } from "@/config/i18n.config";
import { readPreorderBalanceToken } from "@/lib/payments/preorder-balance-link";
import { createPreorderBalancePaymateSession } from "@/lib/payments/preorder-balance-paymate";
import { buildGatewayReturnUrl } from "@/lib/payments/gateway-return-bridge";
import {
  PAYMATE_BALANCE_PARAM,
  PAYMATE_RETURN_PATH,
} from "@/lib/payments/paymate-return";

const BodySchema = z.object({
  locale: z.string().max(10).optional(),
  /** The signed balance link, for a caller with no session — see that route. */
  accessToken: z.string().max(200).optional(),
});

/**
 * POST /api/orders/[id]/preorder-balance/paymate
 *
 * Start paying a pre-order balance with PayMate. Returns the checkout page to
 * send the shopper to; PayMate brings them back through the return bridge to
 * where they started, whose verify call — and PayMate's webhook — record it.
 *
 * The same two ways in as the card balance route — the signed-in owner, or a
 * holder of the signed link — and the return address is built here from the
 * request and the order, never taken from the body.
 */
export const POST = withApi<{ id: string }>(
  {
    auth: "optional",
    rateLimit: { action: "orders:preorder-balance:paymate", preset: "moderate" },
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
    }?${PAYMATE_BALANCE_PARAM}=return`;

    const result = await createPreorderBalancePaymateSession({
      orderId: params.id,
      customerId: viaAccessLink ? undefined : session?.user?.id,
      viaAccessLink,
      returnUrl: buildGatewayReturnUrl({
        bridgePath: PAYMATE_RETURN_PATH,
        successUrl: back,
        failureUrl: back,
      }),
    });
    return successResponse(result);
  },
);
