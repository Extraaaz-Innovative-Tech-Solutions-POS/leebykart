import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { activatePlan, assignPlan, listPlans, saveDraft } from "@/lib/extraaaz/commission-plans";
import { requireMemberRole } from "@/lib/extraaaz/access";
import { networkRoute } from "@/lib/extraaaz/route";

const bp = z.number().int().min(0).max(10000);
const Rates = { platformBp: bp.optional(), franchiseBp: bp.optional(), distributorBp: bp.optional() };
const Band = z.object({ minBp: bp, maxBp: bp });

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save_draft"),
    planKey: z.string().max(40).optional(),
    name: z.string().trim().min(2).max(120),
    notes: z.string().max(1000).optional(),
    type: z.enum(["percent", "slab", "category"]),
    base: z.object({ platformBp: bp, franchiseBp: bp, distributorBp: bp }),
    slabs: z.array(z.object({ minPaise: z.number().int().min(0), ...Rates })).max(20).optional(),
    categories: z.array(z.object({ categoryId: z.string().min(1), ...Rates })).max(200).optional(),
    suppliers: z.array(z.object({ supplierVendorId: z.string().min(1), ...Rates })).max(200).optional(),
    bands: z.object({ franchise: Band, distributor: Band }),
  }),
  z.object({ action: z.literal("activate"), planId: z.string().min(1) }),
  z.object({
    action: z.literal("assign"),
    organisationId: z.string().min(1),
    planId: z.string().optional(),
    rateBp: bp.nullable().optional(),
  }),
]);

export const GET = networkRoute("commission-plans:list", async ({ viewer }) => {
  const plans = await listPlans();
  // An organisation sees the bands it works inside, not the platform's other plans.
  return successResponse({ plans: viewer.scope.level === "platform" ? plans : plans.filter((p) => p.status === "active") });
});

export const POST = networkRoute(
  "commission-plans:action",
  async ({ request, viewer, audit }) => {
    const body = await validateBody(request, ActionSchema);
    if (body.action === "save_draft") {
      const { action: _a, ...input } = body;
      return successResponse({ plan: await saveDraft(viewer, input, audit()) }, "Draft saved", 201);
    }
    if (body.action === "activate") {
      await activatePlan(viewer, body.planId, audit());
      return successResponse({ ok: true }, "Plan activated");
    }
    requireMemberRole(viewer, ["owner"]);
    await assignPlan(viewer, body, audit());
    return successResponse({ ok: true }, "Commission terms saved");
  },
  { preset: "strict" },
);
