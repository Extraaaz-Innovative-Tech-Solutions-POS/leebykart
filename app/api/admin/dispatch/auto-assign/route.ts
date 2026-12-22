import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { runDispatchPass } from "@/lib/delivery/auto-dispatch";

/**
 * POST /api/admin/dispatch/auto-assign — "Run matching now": one dispatch pass
 * (offers in offer mode, assignment in direct mode, with auto-assign off too).
 */
export const POST = withApi(
  { auth: "admin", rateLimit: { action: "admin:dispatch:auto-assign" }, demo: "block-mutations" },
  async ({ request }) => {
    const body = await request.json().catch(() => ({}));
    const result = await runDispatchPass({ branchId: body.branchId ? String(body.branchId) : undefined, manual: true });
    return successResponse(result);
  },
);
