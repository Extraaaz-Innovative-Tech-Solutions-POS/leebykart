import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateQuery } from "@/lib/api/validate";
import { customerChatList } from "@/lib/delivery/chat";
import { RiderChatWebPageQuery } from "@/lib/delivery/chat-web-query";

/**
 * GET /api/rider-chats — the signed-in shopper's chats with riders over all
 * their orders, the ones with something said, newest message first, with the
 * unread total: the account inbox lists them beside the store's conversations.
 * The shopper app reads the same list from GET /rider-chats.
 */
export const GET = withApi(
  { auth: "user", rateLimit: { action: "orders:rider-chat", preset: "lenient" } },
  async ({ request, session }) => {
    const query = validateQuery(request, RiderChatWebPageQuery);
    return successResponse(await customerChatList(session.user.id, query));
  },
);
