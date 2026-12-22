import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { validateOptionalBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { reverseRiderTopUp } from "@/lib/delivery/top-ups";
import { RiderTopUp } from "@/models/rider-top-up.model";

const Body = z.object({ reason: z.string().trim().max(500).optional() });

/**
 * POST /api/admin/riders/[id]/top-ups/[topUpId]/refund: give a paid top-up
 * back. Posts `top_up_reversed` (the mirror of the original split) and marks
 * the top-up refunded; sending the money back is done where it was received.
 * A second call answers with the first.
 */
export const POST = withApi<{ id: string; topUpId: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:top-ups:refund" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    if (!Types.ObjectId.isValid(params.id) || !Types.ObjectId.isValid(params.topUpId)) throw new NotFoundError("Top-up");
    const body = await validateOptionalBody(request, Body);
    await connectDB();
    const owned = await RiderTopUp.exists({ _id: params.topUpId, riderId: params.id });
    if (!owned) throw new NotFoundError("Top-up");
    const { topUp, reversed } = await reverseRiderTopUp({
      topUpId: params.topUpId,
      by: session.user.id,
      reason: body.reason,
      audit: createAuditContext(request, session),
    });
    return successResponse({ topUp, reversed }, reversed ? "Top-up refunded" : "Top-up already refunded");
  },
);
