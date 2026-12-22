import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { autoAssignJob, listDispatchBoard } from "@/lib/delivery/dispatch";
import { getSettings } from "@/models/settings.model";
import { createJobForConsignment } from "@/lib/delivery/jobs";
import { isBoardView, pageDispatchBoard } from "@/lib/delivery/dispatch-board";

/**
 * GET /api/admin/dispatch/jobs — the dispatch board (module spec §12
 * "Delivery · Board"): unassigned, assigned, on the way and failed jobs,
 * filterable by status, branch and rider. With `view=attention|queue|active|done`
 * it answers one page of that view (`cursor`, `limit`, `branchId`, `zoneId`,
 * `riderId`, `status`, `from`, `to`) with the count of every view; without
 * it, the older unpaged list.
 *
 * POST — creates a job for one consignment, "by hand when a dispatcher sends
 * it to a rider" (module spec §4). The dispatch sweep creates one for every
 * consignment reaching Processing (lib/delivery/auto-dispatch.ts); this is
 * the dispatcher sending one sooner, or a pending one.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:dispatch:jobs:list" } },
  async ({ request }) => {
    const { searchParams } = request.nextUrl;
    const view = searchParams.get("view");
    if (view !== null) {
      if (!isBoardView(view)) throw new ValidationError({ view: ["Choose attention, queue, active or done."] });
      const requested = Number(searchParams.get("limit"));
      const date = (key: string) => {
        const value = searchParams.get(key);
        const parsed = value ? new Date(value) : undefined;
        return parsed && !Number.isNaN(parsed.getTime()) ? parsed : undefined;
      };
      const [board, settings] = await Promise.all([
        pageDispatchBoard({
          view,
          cursor: searchParams.get("cursor"),
          limit: Number.isInteger(requested) && requested >= 1 ? Math.min(requested, 100) : 50,
          filters: {
            branchId: searchParams.get("branchId") || undefined,
            zoneId: searchParams.get("zoneId") || undefined,
            riderId: searchParams.get("riderId") || undefined,
            status: searchParams.get("status") || undefined,
            from: date("from"),
            to: date("to"),
          },
        }),
        getSettings(),
      ]);
      return successResponse({
        ...board,
        dispatch: {
          mode: settings.delivery?.dispatch?.mode ?? "direct",
          searchRadiusKm: settings.delivery?.dispatch?.searchRadiusKm ?? 8,
        },
      });
    }
    const jobs = await listDispatchBoard({
      status: searchParams.get("status") || undefined,
      branchId: searchParams.get("branchId") || undefined,
      riderId: searchParams.get("riderId") || undefined,
      zoneId: searchParams.get("zoneId") || undefined,
      orderId: searchParams.get("orderId") || undefined,
    });
    return successResponse({ items: jobs });
  },
);

export const POST = withApi(
  { auth: "admin", rateLimit: { action: "admin:dispatch:jobs:create" }, demo: "block-mutations" },
  async ({ request }) => {
    const body = await request.json().catch(() => ({}));
    const orderId = String(body.orderId || "");
    const subOrderIndex = Number(body.subOrderIndex);
    if (!Types.ObjectId.isValid(orderId) || !Number.isInteger(subOrderIndex) || subOrderIndex < 0) {
      throw new ValidationError({ orderId: ["Send a valid orderId and subOrderIndex."] });
    }
    const job = await createJobForConsignment({ orderId, subOrderIndex });
    // With auto-assign on, a job a dispatcher sends is offered to the best
    // rider at once, as the sweep would; it stays on the board if there is none.
    if ((await getSettings()).delivery?.autoAssign) {
      const assigned = await autoAssignJob(job._id).catch(() => null);
      if (assigned) return successResponse(assigned, "Delivery job created and assigned", 201);
    }
    return successResponse(job, "Delivery job created", 201);
  },
);
