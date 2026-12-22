import { riderChatListRoute } from "@/lib/api-core/rider/chat";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderChatListRoute);
