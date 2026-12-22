import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { assignJob } from "@/lib/delivery/dispatch";

export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:dispatch:assign" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    const { id } = params;
    const body = await request.json().catch(() => ({}));
    const riderId = String(body.riderId || "");
    if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(riderId)) {
      throw new ValidationError({ riderId: ["Send a valid riderId."] });
    }
    const result = await assignJob(id, riderId, session.user.id);
    return successResponse(result);
  },
);
