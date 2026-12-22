import type { NextRequest } from "next/server";
import {
  gatewayReturnOutcome,
  gatewayReturnResponse,
  readGatewayReturnFields,
  resolveGatewayReturnRedirect,
} from "@/lib/payments/gateway-return-bridge";
import {
  SSLCOMMERZ_RETURN_PARAM,
  SSLCOMMERZ_TRAN_ID_PATTERN,
  SSLCOMMERZ_VAL_ID_PATTERN,
} from "@/lib/payments/sslcommerz-return";

/**
 * SSLCommerz's `success_url`, `fail_url` and `cancel_url`: the payer's browser
 * arrives here from SSLCommerz's hosted page with a form POST.
 *
 * It verifies nothing and writes nothing (see
 * lib/payments/gateway-return-bridge.ts). The `status` SSLCommerz posts is
 * never read: which URL this was is ours, set when the session was opened,
 * and only `tran_id` and `val_id` travel on — to the success page, which asks
 * the validation API through its verify route. The IPN settles the payment on
 * its own if the payer never gets that far.
 */
async function redirectPayer(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const outcome = gatewayReturnOutcome(query) ?? "failed";
  const location = resolveGatewayReturnRedirect({
    query,
    fields: await readGatewayReturnFields(request),
    succeeded: outcome === "success",
    passOn: [
      {
        name: "tran_id",
        pattern: SSLCOMMERZ_TRAN_ID_PATTERN,
        as: SSLCOMMERZ_RETURN_PARAM.tranId,
      },
      {
        name: "val_id",
        pattern: SSLCOMMERZ_VAL_ID_PATTERN,
        as: SSLCOMMERZ_RETURN_PARAM.valId,
      },
    ],
    failureParam: SSLCOMMERZ_RETURN_PARAM.error,
    failureReason: outcome === "success" ? undefined : outcome,
  });
  return gatewayReturnResponse(location);
}

export const POST = redirectPayer;

/** SSLCommerz posts; a GET (a reload, a proxy that rewrote the method) must not dead-end. */
export const GET = redirectPayer;
