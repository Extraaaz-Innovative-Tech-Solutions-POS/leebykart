import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { notFoundResponse, successResponse } from "@/lib/api/response";
import { readLiveTracking, toLiveTrackingView } from "@/lib/delivery/customer-tracking";
import { Order } from "@/models";

/**
 * GET /api/orders/[id]/tracking — the signed-in shopper follows their own
 * rider (module spec §11): from pickup to delivery, the rider's first name and
 * latest position, the shopper's own pin and an estimated arrival. Someone
 * else's order is not found. Never cached.
 */
export const GET = withApi<{ id: string }>(
  { auth: "user", rateLimit: { action: "orders:tracking", preset: "browse" } },
  async ({ params, session }) => {
    if (!Types.ObjectId.isValid(params.id)) return notFoundResponse("Order");
    const order = await Order.findOne({ _id: params.id, customerId: session.user.id })
      .select("_id")
      .lean<{ _id: unknown } | null>();
    if (!order) return notFoundResponse("Order");
    return successResponse(toLiveTrackingView(await readLiveTracking({ orderId: order._id })));
  },
);
