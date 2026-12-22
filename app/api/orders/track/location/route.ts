import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { notFoundResponse, successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { readLiveTracking, toLiveTrackingView } from "@/lib/delivery/customer-tracking";
import { readOrderTrackingToken } from "@/lib/delivery/tracking-token";

const Body = z.object({ token: z.string().min(20).max(120) });

/**
 * POST /api/orders/track/location — a guest follows the rider with the token
 * the order lookup (POST /api/orders/track) gave them (module spec §11, §20).
 * The token is for one order and expires; it travels in the body so it is never
 * in a link. One that does not open reads as an order that is not there.
 */
export const POST = withApi(
  { rateLimit: { action: "orders:track-location", preset: "browse" } },
  async ({ request }) => {
    const orderId = readOrderTrackingToken((await validateBody(request, Body)).token);
    if (!orderId) return notFoundResponse("Order");
    return successResponse(toLiveTrackingView(await readLiveTracking({ orderId })));
  },
);
