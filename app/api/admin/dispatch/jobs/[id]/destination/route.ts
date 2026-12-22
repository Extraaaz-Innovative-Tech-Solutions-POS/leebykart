import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { moveDestination } from "@/lib/delivery/dispatcher-actions";

const Body = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

/** PATCH /api/admin/dispatch/jobs/[id]/destination — move the delivery pin, before pickup (module spec §7). Audited. */
export const PATCH = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:destination" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Job");
    const { lat, lng } = await validateBody(request, Body);
    const job = await moveDestination({
      jobId: params.id,
      by: session.user.id,
      audit: createAuditContext(request, session),
      lat,
      lng,
    });
    return successResponse(job, "Pin moved");
  },
);
