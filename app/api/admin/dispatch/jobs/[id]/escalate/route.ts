import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { flagAttention } from "@/lib/delivery/offers";
import { DELIVERY_ATTENTION_REASON, type DeliveryAttentionReason } from "@/models/delivery-job.model";

/**
 * POST /api/admin/dispatch/jobs/[id]/escalate { reason? } — puts a waiting job
 * on the Needs attention list by hand (default reason: no rider).
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:escalate" }, demo: "block-mutations" },
  async ({ request, params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Job");
    const body = await request.json().catch(() => ({}));
    const reason = (body.reason ?? DELIVERY_ATTENTION_REASON.NO_RIDER) as DeliveryAttentionReason;
    if (!Object.values(DELIVERY_ATTENTION_REASON).includes(reason)) {
      throw new ValidationError({ reason: ["Not a known reason."] });
    }
    const flagged = await flagAttention(params.id, reason, new Date());
    if (!flagged) throw new ConflictError("This job is no longer waiting, or already flagged.", { reason: "JOB_CHANGED" });
    return successResponse({ flagged: true });
  },
);
