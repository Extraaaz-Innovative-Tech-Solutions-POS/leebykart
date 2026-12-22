import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { DISPUTE_KINDS, DISPUTE_STATUSES } from "@/models/network/dispute.model";
import { listDisputes, openDispute, updateDispute } from "@/lib/extraaaz/logistics";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

const BodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("open"),
    orderId: z.string().min(1),
    kind: z.enum(DISPUTE_KINDS),
    note: z.string().trim().min(3).max(2000),
    amountPaise: z.number().int().min(0).optional(),
    awb: z.string().trim().max(60).optional(),
  }),
  z.object({
    action: z.literal("update"),
    id: z.string().min(1),
    note: z.string().trim().max(2000).optional(),
    takeOwnership: z.boolean().optional(),
    status: z.enum(DISPUTE_STATUSES).optional(),
    outcome: z.string().trim().max(2000).optional(),
  }),
]);

export const GET = networkRoute("disputes:read", async ({ request, viewer }) => {
  return successResponse({ disputes: await listDisputes(viewer, searchParam(request, "status")) });
});

export const POST = networkRoute("disputes:write", async ({ request, viewer, audit }) => {
  const body = await validateBody(request, BodySchema);
  if (body.action === "open") {
    const { action: _action, ...input } = body;
    return successResponse({ dispute: await openDispute(viewer, input, audit()) }, "Dispute opened");
  }
  const { action: _action, id, ...input } = body;
  await updateDispute(viewer, id, input, audit());
  return successResponse({ ok: true }, "Dispute updated");
});
