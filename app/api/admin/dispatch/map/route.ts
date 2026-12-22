import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { computeEtag, matchesIfNoneMatch, notModifiedResponse } from "@/lib/api/etag";
import { parseBbox, parseSince, readDispatchMap } from "@/lib/delivery/dispatch-map";

/**
 * GET /api/admin/dispatch/map — what the dispatch map draws (module spec §12,
 * §19; delivery v2 plan §5.3): the open jobs as pins, the riders on duty at
 * their latest position, the branches and the delivery zones, with the maps
 * configuration to draw them on. Whoever may view dispatch. Riders' positions
 * are there while the store tracks at all (Settings → Maps).
 *
 * `bbox=west,south,east,north` keeps to what is on screen; `since=` (ISO time or
 * epoch ms) keeps to riders whose position changed after it. The answer has an
 * ETag, so the 10 s poll costs a 304 when nothing moved.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:dispatch:map", preset: "browse" } },
  async ({ request }) => {
    const params = request.nextUrl.searchParams;
    const snapshot = await readDispatchMap(new Date(), {
      bbox: parseBbox(params.get("bbox")),
      since: parseSince(params.get("since")),
    });
    const etag = computeEtag(snapshot);
    if (matchesIfNoneMatch(request, etag)) return notModifiedResponse(etag);
    const response = successResponse(snapshot);
    response.headers.set("ETag", etag);
    return response;
  },
);
