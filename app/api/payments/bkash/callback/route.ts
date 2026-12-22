import type { NextRequest } from "next/server";
import {
  gatewayReturnResponse,
  readGatewayReturnFields,
  resolveGatewayReturnRedirect,
} from "@/lib/payments/gateway-return-bridge";
import {
  BKASH_PAYMENT_ID_PATTERN,
  BKASH_RETURN_PARAM,
} from "@/lib/payments/bkash-return";

/**
 * bKash's `callbackURL`: the payer's browser arrives here from bKash's page
 * with `paymentID`, `status` (`success`, `failure` or `cancel`) and a
 * signature added to the query.
 *
 * It verifies nothing and writes nothing (see
 * lib/payments/gateway-return-bridge.ts). `status` only picks the page: on
 * `success` the `paymentID` goes to the success page, whose verify call finds
 * the checkout again and only then executes the payment — no money moves
 * before that, and none for a checkout that can no longer take it.
 */
async function redirectPayer(request: NextRequest) {
  const fields = await readGatewayReturnFields(request);
  const status = String(fields.get("status") || "").toLowerCase();
  const location = resolveGatewayReturnRedirect({
    query: request.nextUrl.searchParams,
    fields,
    succeeded: status === "success",
    passOn: [
      {
        name: "paymentID",
        pattern: BKASH_PAYMENT_ID_PATTERN,
        as: BKASH_RETURN_PARAM.paymentId,
      },
    ],
    failureParam: BKASH_RETURN_PARAM.error,
    failureReason: status === "cancel" ? "cancelled" : "failed",
  });
  return gatewayReturnResponse(location);
}

export const GET = redirectPayer;

/** bKash redirects; a POST (a proxy that rewrote the method) must not dead-end. */
export const POST = redirectPayer;
