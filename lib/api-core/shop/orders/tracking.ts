import { OrderLiveTracking, TrackLocationRequest } from "@/contracts/mobile/shop/v1/orders";
import { defineRoute } from "@/lib/api-core/registry";
import { readLiveTracking, toLiveTrackingView } from "@/lib/delivery/customer-tracking";
import { readOrderTrackingToken } from "@/lib/delivery/tracking-token";
import { findCustomerOrder, orderNotFound } from "./detail";

/**
 * GET /orders/{id}/tracking: the signed-in shopper follows their own rider
 * (module spec §11). Someone else's order is a 404.
 */
export const orderTrackingRoute = defineRoute({
  id: "orders.tracking",
  method: "GET",
  path: "/orders/{id}/tracking",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "orders:tracking", preset: "browse" },
  output: OrderLiveTracking,
  handler: async ({ params, session }) => {
    const order = await findCustomerOrder(params.id, session.user.id);
    return toLiveTrackingView(await readLiveTracking({ orderId: order._id }));
  },
});

/**
 * POST /orders/track/location: a guest follows the rider with the token the
 * order lookup gave them (module spec §11, §20). The token is the proof: it is
 * for one order and expires, and it travels in the body so it is never in a
 * link. A token that does not open is a 404, like an order that is not there.
 */
export const orderTrackLocationRoute = defineRoute({
  id: "orders.track.location",
  method: "POST",
  path: "/orders/track/location",
  auth: "none",
  cache: { kind: "private" },
  rateLimit: { bucket: "orders:track-location", preset: "browse" },
  demo: "default",
  input: TrackLocationRequest,
  output: OrderLiveTracking,
  handler: async ({ input }) => {
    const orderId = readOrderTrackingToken(input.token);
    if (!orderId) throw orderNotFound();
    return toLiveTrackingView(await readLiveTracking({ orderId }));
  },
});
