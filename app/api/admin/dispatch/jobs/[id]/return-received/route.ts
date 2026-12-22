import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { createAuditContext } from "@/lib/audit";
import { confirmReturnReceived } from "@/lib/delivery/dispatcher-actions";

/** POST /api/admin/dispatch/jobs/[id]/return-received — a returned parcel reached the branch (module spec §4). */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:return-received" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Job");
    const job = await confirmReturnReceived({
      jobId: params.id,
      by: session.user.id,
      audit: createAuditContext(request, session),
    });
    return successResponse(job, "Return confirmed");
  },
);
