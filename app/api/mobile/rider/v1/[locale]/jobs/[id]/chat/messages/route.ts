import { riderChatMessagesRoute, riderChatSendRoute } from "@/lib/api-core/rider/chat";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderChatMessagesRoute);
export const POST = riderPrivateRoute(riderChatSendRoute);
