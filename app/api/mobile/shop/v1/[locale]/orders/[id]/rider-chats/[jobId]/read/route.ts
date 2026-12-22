import { orderRiderChatReadRoute } from "@/lib/api-core/shop/orders/rider-chat";
import { privateRoute } from "@/lib/api-next/routes";

export const POST = privateRoute(orderRiderChatReadRoute);
