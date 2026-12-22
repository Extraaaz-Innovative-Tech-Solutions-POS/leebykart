import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody, validateQuery } from "@/lib/api/validate";
import { afterResponse } from "@/lib/after-response";
import { SendRiderChatMessageRequest } from "@/contracts/mobile/shop/v1/rider-chat";
import { customerChatMessages, sendCustomerChatMessage } from "@/lib/delivery/chat";
import { RiderChatWebPageQuery } from "@/lib/delivery/chat-web-query";

type Params = { id: string; jobId: string };

/**
 * GET /api/orders/[id]/rider-chats/[jobId]/messages — the chat with the rider
 * who delivers the shopper's own order, newest message first, with the chat; a
 * closed chat stays readable. Opening it does not mark it read. Somebody
 * else's order, or a job without a chat, is 404.
 */
export const GET = withApi<Params>(
  { auth: "user", rateLimit: { action: "orders:rider-chat", preset: "lenient" } },
  async ({ request, params, session }) => {
    const query = validateQuery(request, RiderChatWebPageQuery);
    return successResponse(
      await customerChatMessages(session.user.id, params.id, params.jobId, query),
    );
  },
);

/**
 * POST /api/orders/[id]/rider-chats/[jobId]/messages — the shopper writes to
 * the rider, from the account's order page or inbox. `clientMessageId` is the
 * page's UUID for the message: a retry answers the message already sent. A
 * closed chat is refused with 409 `CHAT_CLOSED`. The rider's push goes out
 * after the answer.
 */
export const POST = withApi<Params>(
  {
    auth: "user",
    rateLimit: { action: "orders:rider-chat:send", preset: "lenient" },
    demo: "block-mutations",
  },
  async ({ request, params, session }) => {
    const body = await validateBody(request, SendRiderChatMessageRequest);
    return successResponse(
      await sendCustomerChatMessage(
        session.user.id,
        params.id,
        params.jobId,
        { message: body.message, clientMessageId: body.clientMessageId },
        { defer: (task) => afterResponse(async () => task()) },
      ),
    );
  },
);
