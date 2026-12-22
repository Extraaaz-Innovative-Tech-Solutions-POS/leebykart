import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/api/errors";
import { paginatedResponse } from "@/lib/api/response";
import { validateQuery } from "@/lib/api/validate";
import { fetchRiderJobList } from "@/lib/delivery/rider-job-list";
import { RiderJobListQuerySchema } from "@/lib/validations/list-query";

/**
 * GET /api/admin/riders/[id]/jobs?status=&search=&page=&limit= — the jobs
 * given to one rider, newest first, a page at a time, with how many each of
 * the Jobs tab's views holds (`counts`; lib/delivery/rider-job-list.ts).
 * Whoever may view dispatch, as the board itself.
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:jobs" } },
  async ({ request, params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Rider");
    const query = validateQuery(request, RiderJobListQuerySchema);
    const list = await fetchRiderJobList(params.id, query);
    return paginatedResponse(list.items, list.page, list.limit, list.total, { counts: list.counts });
  },
);
