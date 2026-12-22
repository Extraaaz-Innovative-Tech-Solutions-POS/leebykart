import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import { ValidationError } from "@/lib/api/errors";
import { requireConversationViewer } from "@/lib/conversations/service";
import {
  deleteSavedReply,
  updateSavedReply,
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

type Params = { id: string; replyId: string };

export const PATCH = withApi<Params>(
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
    return successResponse(
      {
        reply: await updateSavedReply({
          conversationId: params.id,
          replyId: params.replyId,
          viewer,
          ...parsed.data,
        }),
      },
      "Saved reply updated",
    );
  },
);

export const DELETE = withApi<Params>(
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
    await deleteSavedReply({
      conversationId: params.id,
      replyId: params.replyId,
      viewer,
    });
    return successResponse({ deleted: true }, "Saved reply deleted");
  },
);
