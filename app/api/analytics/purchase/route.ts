import * as z from "zod";
import { isObjectIdOrHexString } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { notFoundResponse, successResponse } from "@/lib/api/response";
import { RateLimitError } from "@/lib/api/errors";
import { rateLimitByIP, SHOPPING_ADDRESS_ALLOWANCE } from "@/lib/api/rate-limit-middleware";
import { rateLimitMessage } from "@/lib/api/rate-limit-message";
import { resolveClientIp } from "@/lib/api/client-ip";
import { lookUpGuestOrder } from "@/lib/orders/guest-order-tracking";
import { purchaseOrderForAnalytics } from "@/lib/analytics/purchase-order";
import { Order } from "@/models";

const PurchaseLookupSchema = z.object({
  orderId: z.string().trim().max(64).optional(),
  orderNumber: z.string().trim().max(64).optional(),
  identifier: z.string().trim().max(320).optional(),
}).refine((value) => value.orderId || value.orderNumber, "Order reference required");

/** Read-only lookup: URL parameters and browser snapshots are never proof of purchase. */
export const POST = withApi({ auth: "optional" }, async ({ request, session }) => {
  await rateLimitByIP(request, "strict", SHOPPING_ADDRESS_ALLOWANCE);
  const body = await validateBody(request, PurchaseLookupSchema);
  if (body.orderId && !isObjectIdOrHexString(body.orderId)) return notFoundResponse("Order");
  const reference = {
    ...(body.orderId ? { _id: body.orderId } : {}),
    ...(body.orderNumber ? { orderNumber: body.orderNumber.toUpperCase() } : {}),
  };
  if (session) {
    const order = await Order.findOne({ customerId: session.user.id, ...reference })
      .select("orderNumber currency total items status paymentStatus paymentMethod codAdvance")
      .lean();
    if (order) return successResponse(purchaseOrderForAnalytics(order));
  }
  if (body.orderNumber && body.identifier) {
    const lookup = await lookUpGuestOrder({
      orderNumber: body.orderNumber, contact: body.identifier,
      ip: resolveClientIp(request.headers) ?? undefined,
    });
    if (lookup.kind === "rate_limited") {
      throw new RateLimitError(await rateLimitMessage(request, lookup.retryAfter), lookup.retryAfter);
    }
    if (lookup.kind === "found" && (!body.orderId || String(lookup.order._id) === body.orderId)) {
      return successResponse(purchaseOrderForAnalytics(lookup.order));
    }
  }
  return notFoundResponse("Order");
});
