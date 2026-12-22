import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { paginatedResponse, successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { validateBody, validateQuery } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { createPayout } from "@/lib/delivery/payouts";
import { managerPayoutViews } from "@/lib/delivery/payout-view";
import { fetchRiderPayoutList } from "@/lib/delivery/rider-payout-list";
import { RiderPayoutListQuerySchema } from "@/lib/validations/list-query";

const CreateBody = z.object({
  riderId: z.string(),
  /** Left out, everything available. */
  amount: z.number().positive().optional(),
  note: z.string().trim().max(1000).optional(),
  /** Record it as paid now; otherwise it waits as pending. */
  paid: z
    .object({
      method: z.enum(["cash", "bank_transfer", "mobile_wallet"]),
      reference: z.string().trim().max(200).optional(),
    })
    .optional(),
  /** Pay below the rider's minimum, with a reason. */
  overrideMinimum: z.object({ reason: z.string().trim().min(3).max(500) }).optional(),
});

/**
 * GET /api/admin/rider-payouts?status=&source=&rider=&search=&page=&limit= —
 * requests first, then pending and paid, unless a sort is asked for (module
 * spec §9, §19; lib/delivery/rider-payout-list.ts).
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:rider-payouts:list" } },
  async ({ request }) => {
    const query = validateQuery(request, RiderPayoutListQuerySchema);
    const list = await fetchRiderPayoutList(query);
    return paginatedResponse(list.items, list.page, list.limit, list.total);
  },
);

/** POST /api/admin/rider-payouts — "Pay rider": record a payout now, paid or pending. */
export const POST = withApi(
  { auth: "admin", rateLimit: { action: "admin:rider-payouts:create" }, demo: "block-mutations" },
  async ({ request, session }) => {
    const body = await validateBody(request, CreateBody);
    if (!Types.ObjectId.isValid(body.riderId)) throw new ValidationError({ riderId: ["Not a rider."] });
    const payout = await createPayout({
      riderId: body.riderId,
      amount: body.amount,
      note: body.note,
      by: session.user.id,
      audit: createAuditContext(request, session),
      markPaid: body.paid,
      overrideMinimum: body.overrideMinimum,
    });
    const [view] = await managerPayoutViews([payout]);
    return successResponse(view, body.paid ? "Payout recorded as paid" : "Payout created", 201);
  },
);
