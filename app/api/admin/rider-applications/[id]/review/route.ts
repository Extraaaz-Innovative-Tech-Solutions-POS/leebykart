import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { createAuditContext } from "@/lib/audit";
import { takeApplicationForReview } from "@/lib/delivery/application-review";

const Body = z.object({
  /** Take it from the reviewer who has it, when they are not looking at it. */
  takeOver: z.boolean().optional(),
});

/**
 * POST /api/admin/rider-applications/[id]/review — take an application for
 * review, so nobody else decides it while this reviewer looks (module spec §3).
 * Taking it again is fine; another reviewer's is refused (`ALREADY_TAKEN`)
 * unless `takeOver` says to take it.
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:rider-applications:review" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    const body = Body.parse(await request.json().catch(() => ({})));
    const application = await takeApplicationForReview({
      applicationId: params.id,
      reviewerId: session.user.id,
      takeOver: body.takeOver,
      audit: createAuditContext(request, session),
    });
    return successResponse({ id: String(application._id), status: application.status }, "Application taken for review");
  },
);
