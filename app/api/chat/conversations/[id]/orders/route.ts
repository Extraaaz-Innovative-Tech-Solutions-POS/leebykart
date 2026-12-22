import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import {
  listShareableOrders,
  requireConversationViewer,
} from "@/lib/conversations/service";
import { resolveConversationViewer } from "@/lib/conversations/viewer";

/**
 * GET /api/chat/conversations/{id}/orders: the shopper's own latest orders
 * they may ask this conversation's store about, for the composer's order
 * picker. In a seller's conversation, only the orders that hold that seller's
 * goods; the server decides, and refuses anyone but the shopper.
 */
export const GET = withApi<{ id: string }>(
  { auth: "user" },
  async ({ request, params, session }) => {
    await rateLimitByUser(
      request,
      session.user.id,
      "chat:orders:list",
      "lenient",
      session.user.role,
    );
    const viewer = requireConversationViewer(
      await resolveConversationViewer({ session }),
    );
    const orders = await listShareableOrders({
      conversationId: params.id,
      viewer,
    });
    return successResponse({ orders });
  },
);
