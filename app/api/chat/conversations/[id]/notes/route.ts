import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import { ValidationError } from "@/lib/api/errors";
import {
  addConversationNote,
  requireConversationViewer,
} from "@/lib/conversations/service";
import { resolveConversationViewer } from "@/lib/conversations/viewer";

const NoteSchema = z.object({
  body: z.string().trim().min(1, "Write a note.").max(4000),
  clientMessageId: z.string().trim().max(100).optional(),
});

/**
 * An internal note: words the team keeps on a thread for itself. It goes to
 * no channel and nobody is notified; the service refuses a shopper or a guest,
 * and a seller or staff member without the right to reply.
 */
export const POST = withApi<{ id: string }>(
  { auth: "user" },
  async ({ request, params, session }) => {
    await rateLimitByUser(
      request,
      session.user.id,
      "chat:notes:create",
      "moderate",
      session.user.role,
    );
    const viewer = requireConversationViewer(
      await resolveConversationViewer({ session }),
    );
    const parsed = NoteSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message || "Invalid note");
    }
    return successResponse(
      await addConversationNote({
        conversationId: params.id,
        viewer,
        body: parsed.data.body,
        clientMessageId: parsed.data.clientMessageId,
      }),
      "Note added",
    );
  },
);
