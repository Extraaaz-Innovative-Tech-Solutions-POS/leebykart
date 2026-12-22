import type { NextRequest } from "next/server";
import {
  gatewayReturnResponse,
  readGatewayReturnFields,
  resolveGatewayReturnRedirect,
} from "@/lib/payments/gateway-return-bridge";
import { isPaymateClosedStatus } from "@/lib/payments/paymate";
import {
  PAYMATE_RETURN_PARAM,
  PAYMATE_TRAN_ID_PATTERN,
} from "@/lib/payments/paymate-return";

/**
 * PayMate's `return_url`: after the receipt, PayMate opens it with `status`
 * and `reference` (ours) added.
 *
 * It verifies nothing and writes nothing (see
 * lib/payments/gateway-return-bridge.ts). Only a `failed` or `cancelled`
 * status sends the payer to the failure page; anything else — `succeeded`,
 * `pending`, or no readable status at all — takes the reference to the success
 * page, whose verify call reads the payment from PayMate. The webhook settles
 * it on its own if the payer never gets that far.
 */
async function redirectPayer(request: NextRequest) {
  const fields = await readGatewayReturnFields(request);
  const status = String(fields.get("status") || "").toLowerCase();
  const closed = isPaymateClosedStatus(status);
  const location = resolveGatewayReturnRedirect({
    query: request.nextUrl.searchParams,
    fields,
    succeeded: !closed,
    passOn: [
      {
        name: "reference",
        pattern: PAYMATE_TRAN_ID_PATTERN,
        as: PAYMATE_RETURN_PARAM.tranId,
      },
    ],
    failureParam: PAYMATE_RETURN_PARAM.error,
    failureReason: status === "cancelled" ? "cancelled" : "failed",
  });
  return gatewayReturnResponse(location);
}

export const GET = redirectPayer;

/** PayMate opens the URL; a POST (a proxy that rewrote the method) must not dead-end. */
export const POST = redirectPayer;
