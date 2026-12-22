import { orderRiderChatMessagesRoute, orderRiderChatSendRoute } from "@/lib/api-core/shop/orders/rider-chat";
import { privateRoute } from "@/lib/api-next/routes";

export const GET = privateRoute(orderRiderChatMessagesRoute);
export const POST = privateRoute(orderRiderChatSendRoute);
