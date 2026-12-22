import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { approvePayout, cancelPayout, failPayout, payPayout } from "@/lib/delivery/payouts";
import { managerPayoutViews } from "@/lib/delivery/payout-view";
import { RiderPayout, type IRiderPayout } from "@/models/rider-payout.model";

const Action = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve"),
    /** Approve below the rider's minimum, with a reason. */
    overrideMinimum: z.object({ reason: z.string().trim().min(3).max(500) }).optional(),
  }),
  z.object({
    action: z.literal("pay"),
    method: z.enum(["cash", "bank_transfer", "mobile_wallet"]),
    reference: z.string().trim().max(200).optional(),
  }),
  z.object({ action: z.literal("fail"), reason: z.string().trim().min(3).max(1000) }),
  z.object({ action: z.literal("cancel") }),
]);

export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:rider-payouts:get" } },
  async ({ params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Payout");
    await connectDB();
    const payout = await RiderPayout.findById(params.id).lean<IRiderPayout | null>();
    if (!payout) throw new NotFoundError("Payout");
    const [view] = await managerPayoutViews([payout]);
    return successResponse(view);
  },
);

/**
 * PATCH /api/admin/rider-payouts/[id] — approve a request, record it paid
 * (with the method and the reference of the money sent), mark a paid one as
 * not arrived, or cancel an open one (module spec §9, §19).
 */
export const PATCH = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:rider-payouts:update" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Payout");
    const body = await validateBody(request, Action);
    const common = { payoutId: params.id, by: session.user.id, audit: createAuditContext(request, session) };
    const payout =
      body.action === "approve"
        ? await approvePayout({ ...common, overrideMinimum: body.overrideMinimum })
        : body.action === "pay"
          ? await payPayout({ ...common, method: body.method, reference: body.reference })
          : body.action === "fail"
            ? await failPayout({ ...common, reason: body.reason })
            : await cancelPayout(common);
    const [view] = await managerPayoutViews([payout]);
    return successResponse(view);
  },
);
