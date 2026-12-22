import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { readRiderLive } from "@/lib/delivery/rider-live";

/**
 * GET /api/admin/riders/[id]/live — the rider's position, open jobs with their
 * next stops, the active route and the arrival times (delivery v2 plan §5.4).
 * Whoever may view riders, as the track route.
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:live", preset: "lenient" } },
  async ({ params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Rider");
    return successResponse(await readRiderLive(params.id));
  },
);
