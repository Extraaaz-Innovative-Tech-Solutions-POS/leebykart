import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { mutationKey } from "@/lib/finance/operations";
import { addWalletAdjustment, WALLET_ADJUSTMENT_KINDS } from "@/lib/delivery/wallet-adjustments";

const Body = z.object({
  kind: z.enum(WALLET_ADJUSTMENT_KINDS),
  amount: z.number().positive(),
  reason: z.string().trim().min(5).max(1000),
});

/**
 * POST /api/admin/riders/[id]/wallet/entries — a bonus, a deduction, or a
 * written-off cash shortage (module spec §8, §19). For people who can pay
 * riders; a reason is required and the entry is audited. Send an
 * `Idempotency-Key` so a retry cannot add it twice.
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:wallet:adjust" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Rider");
    const body = await validateBody(request, Body);
    const result = await addWalletAdjustment({
      riderId: params.id,
      ...body,
      by: session.user.id,
      audit: createAuditContext(request, session),
      requestKey: mutationKey(request),
    });
    return successResponse(result, "Entry added", 201);
  },
);
