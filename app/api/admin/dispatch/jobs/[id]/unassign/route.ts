import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { unassignJob } from "@/lib/delivery/dispatch";

export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:unassign" }, demo: "block-mutations" },
  async ({ params }) => {
    const { id } = params;
    if (!Types.ObjectId.isValid(id)) throw new ValidationError("Invalid job id");
    const job = await unassignJob(id);
    return successResponse(job);
  },
);
