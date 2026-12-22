import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { parseTrailWindow, readRiderTrail } from "@/lib/delivery/rider-live";

/**
 * GET /api/admin/riders/[id]/trail?from&to — the points recorded for the
 * rider's jobs inside a window (default the last 24 hours, at most 7 days).
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:trail", preset: "lenient" } },
  async ({ request, params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Rider");
    const search = request.nextUrl.searchParams;
    const { from, to } = parseTrailWindow(search.get("from"), search.get("to"));
    return successResponse(await readRiderTrail({ riderId: params.id, from, to }));
  },
);
