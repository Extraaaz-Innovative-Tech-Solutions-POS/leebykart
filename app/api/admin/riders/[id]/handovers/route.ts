import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { mutationKey } from "@/lib/finance/operations";
import { createCashHandover } from "@/lib/delivery/cash-handover";
import { RiderCashHandover } from "@/models/rider-cash-handover.model";

const Body = z.object({
  /** The cash counted. Left out, it is the cash expected. */
  amount: z.number().positive().optional(),
  /** Take the rider's pay out of the cash. Left out, the store's default. */
  net: z.boolean().optional(),
  /** The jobs this cash covers; the oldest owing are covered after them. */
  jobIds: z.array(z.string()).max(200).optional(),
  note: z.string().trim().max(1000).optional(),
  branchId: z.string().optional(),
  /** A POS till's open register session: the cash goes into its drawer. */
  tillSessionId: z.string().optional(),
});

/** GET /api/admin/riders/[id]/handovers — the cash a rider has handed in (module spec §6). */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:handovers:list" } },
  async ({ params }) => {
    const { id } = params;
    if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Rider");
    await connectDB();
    const handovers = await RiderCashHandover.find({ riderId: id })
      .populate("receivedBy", "name")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return successResponse({ items: handovers });
  },
);

/**
 * POST /api/admin/riders/[id]/handovers — receive a rider's cash (module spec
 * §6), optionally netting their pay out of it. Send an `Idempotency-Key`: a
 * retry with the same key replays the first receipt instead of taking the cash
 * twice.
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:handovers:create" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    const { id } = params;
    if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Rider");
    const body = await validateBody(request, Body);
    let tillVendorId: string | undefined;
    if (body.tillSessionId) {
      const { registerVendorScope } = await import("@/lib/pos/register-session");
      tillVendorId = await registerVendorScope({ id: session.user.id, role: session.user.role });
    }
    const result = await createCashHandover({
      riderId: id,
      amount: body.amount,
      net: body.net,
      jobIds: body.jobIds,
      receivedBy: session.user.id,
      audit: createAuditContext(request, session),
      note: body.note,
      branchId: body.branchId,
      tillSessionId: body.tillSessionId,
      tillVendorId,
      requestKey: mutationKey(request),
    });
    return successResponse(result, "Cash received", 201);
  },
);
