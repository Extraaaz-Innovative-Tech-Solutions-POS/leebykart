import { orderTrackingRoute } from "@/lib/api-core/shop/orders/tracking";
import { privateRoute } from "@/lib/api-next/routes";

export const GET = privateRoute(orderTrackingRoute);
