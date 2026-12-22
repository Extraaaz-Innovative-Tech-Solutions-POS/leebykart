import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError, ValidationError } from "@/lib/api/errors";
import { readJobTrack } from "@/lib/delivery/dispatch-map";

/**
 * GET /api/admin/riders/[id]/track?jobId= — the route a rider took with one
 * parcel, from pickup (module spec §11, §19). Whoever may view dispatch. Empty
 * while the store keeps no tracking, and gone once the retention period
 * (Settings → Maps, 30 days by default) has passed.
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:track", preset: "lenient" } },
  async ({ request, params }) => {
    const jobId = request.nextUrl.searchParams.get("jobId");
    if (!jobId) throw new ValidationError({ jobId: ["Say which job's route to show."] });
    if (!Types.ObjectId.isValid(params.id) || !Types.ObjectId.isValid(jobId)) throw new NotFoundError("Job");
    return successResponse(await readJobTrack({ riderId: params.id, jobId }));
  },
);
