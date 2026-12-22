import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { getDispatchJobDetail } from "@/lib/delivery/job-detail";

/** GET /api/admin/dispatch/jobs/[id] — one job as a dispatcher sees it: rider, consignment, customer, story and proof. */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:jobs:get" } },
  async ({ params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Job");
    return successResponse(await getDispatchJobDetail(params.id));
  },
);
