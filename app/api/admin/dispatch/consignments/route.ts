import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { listReadyConsignments } from "@/lib/delivery/auto-dispatch";

/**
 * GET /api/admin/dispatch/consignments — consignments ready to dispatch that
 * have no delivery job yet: what a dispatcher picks "Create job" from. The
 * dispatch sweep (/api/cron/delivery-dispatch) gives a job to each one that
 * reaches Processing while delivery is on; this also lists the pending ones,
 * which a dispatcher may send early by hand.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:dispatch:consignments:list" } },
  async () => successResponse({ items: await listReadyConsignments() }),
);
