import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { historyEvent } from "@/lib/delivery/history";
import { DeliveryJob, DELIVERY_JOB_PRIORITY, OPEN_DELIVERY_JOB_STATUSES } from "@/models/delivery-job.model";

/**
 * POST /api/admin/dispatch/jobs/[id]/priority { priority } — "high" jobs are
 * matched before normal ones, whatever their due time. An open job only.
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:priority" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Job");
    const body = await request.json().catch(() => ({}));
    const priority = body.priority;
    if (priority !== DELIVERY_JOB_PRIORITY.NORMAL && priority !== DELIVERY_JOB_PRIORITY.HIGH) {
      throw new ValidationError({ priority: ["Send normal or high."] });
    }
    await connectDB();
    const job = await DeliveryJob.findOneAndUpdate(
      { _id: params.id, status: { $in: OPEN_DELIVERY_JOB_STATUSES } },
      { $set: { priority }, $push: { history: historyEvent("priority", session.user.id, priority) } },
      { new: true },
    ).lean();
    if (!job) throw new ConflictError("This job has already changed.", { reason: "JOB_CHANGED" });
    return successResponse({ job });
  },
);
