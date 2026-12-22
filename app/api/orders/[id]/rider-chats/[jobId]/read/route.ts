import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { markCustomerChatRead } from "@/lib/delivery/chat";

/** POST /api/orders/[id]/rider-chats/[jobId]/read — the shopper has read the rider's messages. */
export const POST = withApi<{ id: string; jobId: string }>(
  {
    auth: "user",
    rateLimit: { action: "orders:rider-chat:read", preset: "lenient" },
    demo: "block-mutations",
  },
  async ({ params, session }) =>
    successResponse(await markCustomerChatRead(session.user.id, params.id, params.jobId)),
);
