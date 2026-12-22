import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { confirmDeliveryWithoutCode } from "@/lib/delivery/dispatcher-actions";

const Body = z.object({
  reason: z.string().trim().min(5).max(1000),
  cashCollected: z.number().min(0).optional(),
  recipientName: z.string().trim().max(200).optional(),
  note: z.string().trim().max(1000).optional(),
});

/**
 * POST /api/admin/dispatch/jobs/[id]/otp-override — the customer has no code:
 * confirm the delivery for the rider, with a written reason (module spec §5).
 * Audited, and on the order's timeline.
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:otp-override" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Job");
    const body = await validateBody(request, Body);
    const job = await confirmDeliveryWithoutCode({
      jobId: params.id,
      by: session.user.id,
      audit: createAuditContext(request, session),
      ...body,
    });
    return successResponse(job, "Delivery confirmed");
  },
);
