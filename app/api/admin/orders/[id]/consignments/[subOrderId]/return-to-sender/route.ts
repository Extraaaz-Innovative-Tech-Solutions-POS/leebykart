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
import { resolveReturnToSender } from "@/lib/orders/return-to-sender";
import { RETURN_TO_SENDER_OUTCOMES } from "@/lib/orders/return-to-sender-rules";

const ReturnToSenderSchema = z.object({
  outcome: z.enum(RETURN_TO_SENDER_OUTCOMES),
  reason: z.string().trim().min(3, "Say what happened to the parcel").max(500),
  /** Keep the return shipping from the refund — honoured only where it may be kept. */
  keepReturnShipping: z.boolean().optional(),
  /** `partial`: the cash the courier collected for the part the customer kept. */
  collected: z.number().min(0).max(1_000_000_000).optional(),
}).refine((body) => body.outcome !== "partial" || body.collected !== undefined, {
  message: "Enter the cash the courier collected",
  path: ["collected"],
});

/**
 * POST /api/admin/orders/[id]/consignments/[subOrderId]/return-to-sender
 *
 * A parcel that came back undelivered is in the store's hands — send it again
 * (`reship`) or call the consignment off (`cancel`), which restocks it and
 * refunds what the customer paid for it. See `resolveReturnToSender`.
 *
 * Or `partial`: the courier says the customer kept part of a cash parcel and
 * paid for that part — delivered, with what was not collected recorded as a
 * refund that moved no money.
 *
 * Sending it again needs only the right to manage orders. Calling it off
 * refunds money, and a partial delivery takes the sale down, so both need the
 * same refund authority as cancelling a paid consignment.
 */
export const POST = withApi<{ id: string; subOrderId: string }>(
  { auth: "user" },
  async ({ request, params, session }) => {
    const access = await assertAdminOrStaffPermissions(
      session as unknown as { user: { id: string; role: string } },
      [STAFF_PERMISSIONS.MANAGE_ORDERS],
    );

    await rateLimitByUser(
      request,
      session.user.id,
      "admin:orders:return-to-sender",
      "moderate",
      session.user.role,
    );

    const { id, subOrderId } = params;
    if (!isValidObjectId(id)) return notFoundResponse("Order");
    if (!isValidObjectId(subOrderId)) return notFoundResponse("Consignment");

    const body = await validateBody(request, ReturnToSenderSchema);
    if (body.outcome === "cancel" && !canIssueRefunds(session.user)) {
      throw new AuthorizationError(
        "Only an admin can call off a returned parcel, because what the customer paid for it has to be refunded",
      );
    }
    if (body.outcome === "partial" && !canIssueRefunds(session.user)) {
      throw new AuthorizationError(
        "Only an admin can record a partial delivery, because what the courier did not collect comes off the sale",
      );
    }

    await connectDB();
    const result = await resolveReturnToSender({
      orderId: id,
      subOrderId,
      outcome: body.outcome,
      reason: body.reason,
      actorUserId: session.user.id,
      actorLabel: session.user.email || session.user.id,
      auditContext: createAuditContext(request, session),
      scopeFilter: buildStaffOrderScopeFilter(access.staffScope),
      keepReturnShipping: body.keepReturnShipping,
      collected: body.collected,
    });

    return successResponse(result);
  },
);
