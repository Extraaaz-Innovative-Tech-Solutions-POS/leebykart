import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { createUnlistedRequest, decideUnlisted, listUnlisted } from "@/lib/extraaaz/catalogue";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

const CandidateSchema = z.object({
  supplierVendorId: z.string().min(1),
  name: z.string().max(200).optional(),
  score: z.number().min(0).max(100).optional(),
  reason: z.string().max(500).optional(),
  source: z.enum(["ai", "rule", "manual"]).optional(),
});

const BodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("request"),
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(4000).optional(),
    imageUrl: z.string().url().max(1000).optional(),
    categoryId: z.string().max(40).optional(),
    targetPricePaise: z.number().int().positive().optional(),
    quantity: z.number().int().positive().max(1_000_000).optional(),
  }),
  z.object({
    action: z.literal("decide"),
    id: z.string().min(1),
    status: z.enum(["sourcing", "matched", "rejected"]),
    note: z.string().trim().max(1000).optional(),
    chosenSupplierVendorId: z.string().optional(),
    catalogueItemId: z.string().optional(),
    candidates: z.array(CandidateSchema).max(20).optional(),
  }),
]);

export const GET = networkRoute("unlisted:read", async ({ request, viewer }) => {
  return successResponse({ requests: await listUnlisted(viewer, searchParam(request, "status")) });
});

export const POST = networkRoute("unlisted:write", async ({ request, viewer, audit }) => {
  const body = await validateBody(request, BodySchema);
  if (body.action === "request") {
    const { action: _action, ...input } = body;
    void _action;
    const created = await createUnlistedRequest(viewer, input, audit());
    return successResponse({ request: created }, "Request sent to the sourcing team", 201);
  }
  const { action: _action, id, ...input } = body;
  void _action;
  await decideUnlisted(viewer, id, input, audit());
  return successResponse({ ok: true }, "Request updated");
});
