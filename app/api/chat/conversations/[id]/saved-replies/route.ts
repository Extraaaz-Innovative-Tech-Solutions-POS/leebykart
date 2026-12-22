import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { createdResponse, successResponse } from "@/lib/api/response";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import { ValidationError } from "@/lib/api/errors";
import { requireConversationViewer } from "@/lib/conversations/service";
import {
  createSavedReply,
  listSavedReplies,
} from "@/lib/conversations/saved-replies";
import { resolveConversationViewer } from "@/lib/conversations/viewer";
import {
  SAVED_REPLY_BODY_MAX_LENGTH,
  SAVED_REPLY_TITLE_MAX_LENGTH,
} from "@/lib/conversations/saved-reply-limits";

const SavedReplySchema = z.object({
  title: z.string().trim().min(1, "Give the reply a title").max(SAVED_REPLY_TITLE_MAX_LENGTH),
  body: z.string().trim().min(1, "Write the reply").max(SAVED_REPLY_BODY_MAX_LENGTH),
});

/** The replies the store this conversation belongs to keeps ready to send. */
export const GET = withApi<{ id: string }>(
  { auth: "user" },
  async ({ request, params, session }) => {
    await rateLimitByUser(
      request,
      session.user.id,
      "chat:saved-replies:list",
      "lenient",
      session.user.role,
    );
    const viewer = requireConversationViewer(
      await resolveConversationViewer({ session }),
    );
    return successResponse({
      replies: await listSavedReplies({ conversationId: params.id, viewer }),
    });
  },
);

export const POST = withApi<{ id: string }>(
  { auth: "user" },
  async ({ request, params, session }) => {
    await rateLimitByUser(
      request,
      session.user.id,
      "chat:saved-replies:write",
      "moderate",
      session.user.role,
    );
    const viewer = requireConversationViewer(
      await resolveConversationViewer({ session }),
    );
    const parsed = SavedReplySchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message || "Invalid saved reply",
      );
    }
    return createdResponse(
      {
        reply: await createSavedReply({
          conversationId: params.id,
          viewer,
          ...parsed.data,
        }),
      },
      "Saved reply created",
    );
  },
);
