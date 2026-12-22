import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { correctDistance } from "@/lib/delivery/dispatcher-actions";

const Body = z.object({ distanceKm: z.number().min(0).max(1000) });

/** PATCH /api/admin/dispatch/jobs/[id]/distance — type the km by hand, before pickup (module spec §7). Audited. */
export const PATCH = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:distance" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Job");
    const { distanceKm } = await validateBody(request, Body);
    const job = await correctDistance({
      jobId: params.id,
      by: session.user.id,
      audit: createAuditContext(request, session),
      distanceKm,
    });
    return successResponse(job, "Distance corrected");
  },
);
