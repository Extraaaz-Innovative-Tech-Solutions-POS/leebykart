import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { validateBody, isValidObjectId } from "@/lib/api/validate";
import { notFoundResponse, successResponse } from "@/lib/api/response";
import { AuthorizationError } from "@/lib/api/errors";
import { STAFF_PERMISSIONS } from "@/config/permissions.config";
import { assertAdminOrStaffPermissions } from "@/lib/access/staff-authz";
import { canIssueRefunds } from "@/lib/access/rbac";
import { buildStaffOrderScopeFilter } from "@/lib/access/staff-scope";
import { rateLimitByUser } from "@/lib/api/rate-limit-middleware";
import { createAuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { RECORDED_ADVANCE_METHODS, recordCodAdvance } from "@/lib/orders/record-cod-advance";

const RecordAdvanceSchema = z.object({
  amount: z.number().positive("Enter the advance the shopper paid").max(1_000_000_000),
  method: z.enum(RECORDED_ADVANCE_METHODS),
  /** The transaction id the shopper sent (a bKash TrxID), when there is one. */
  reference: z.string().trim().max(100).optional(),
  note: z.string().trim().max(500).optional(),
});

/**
 * POST /api/admin/orders/[id]/cod-advance
 *
 * Record an advance a shopper paid outside the checkout on a cash-on-delivery
 * order that has not shipped — see `recordCodAdvance`. Money in the store's
 * books, so it needs the same authority as sending money back.
 */
export const POST = withApi<{ id: string }>(
  { auth: "user" },
  async ({ request, params, session }) => {
    const access = await assertAdminOrStaffPermissions(
      session as unknown as { user: { id: string; role: string } },
      [STAFF_PERMISSIONS.MANAGE_ORDERS],
    );
    if (!canIssueRefunds(session.user)) {
      throw new AuthorizationError("Only an admin can record money paid on an order");
    }
    await rateLimitByUser(request, session.user.id, "admin:orders:cod-advance", "moderate", session.user.role);

    if (!isValidObjectId(params.id)) return notFoundResponse("Order");
    const body = await validateBody(request, RecordAdvanceSchema);

    await connectDB();
    const result = await recordCodAdvance({
      orderId: params.id,
      amount: body.amount,
      method: body.method,
      reference: body.reference,
      note: body.note,
      actorLabel: session.user.email || session.user.id,
      auditContext: createAuditContext(request, session),
      scopeFilter: buildStaffOrderScopeFilter(access.staffScope),
    });
    return successResponse(result);
  },
);
