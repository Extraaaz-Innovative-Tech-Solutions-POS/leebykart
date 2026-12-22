import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { acceptInvite } from "@/lib/extraaaz/organisations";

const AcceptSchema = z.object({ token: z.string().min(16).max(200) });

/** Accept an organisation invitation. The caller is not yet in the network. */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "extraaaz:invites:accept", preset: "strict" } },
  async ({ request, session }) => {
    const { token } = await validateBody(request, AcceptSchema);
    const result = await acceptInvite(token, { id: session.user.id, email: session.user.email });
    return successResponse(result, `You joined ${result.name}`);
  },
);
