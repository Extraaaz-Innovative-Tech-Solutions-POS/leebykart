import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { requireActive } from "@/lib/extraaaz/access";
import {
  cancelRfq,
  decideSample,
  dispatchRfq,
  draftSpecWithAi,
  getRfq,
  inviteSuppliers,
  issuePurchaseOrder,
  markMilestone,
  payAdvance,
  recordQc,
  requestSample,
  saveSpec,
  submitQuote,
} from "@/lib/extraaaz/rfq";
import { networkRoute } from "@/lib/extraaaz/route";
import { MILESTONE_STAGES } from "@/lib/extraaaz/rfq-rules";

type Params = { id: string };

const paise = z.number().int().min(0);

const ActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), supplierIds: z.array(z.string()).min(1).max(20) }),
  z.object({
    action: z.literal("quote"),
    bands: z.array(z.object({ minQuantity: z.number().int().min(1), unitPricePaise: paise })).min(1).max(10),
    leadDays: z.number().int().min(1).max(365),
    samplePricePaise: paise,
    notes: z.string().max(2000).optional(),
  }),
  z.object({ action: z.literal("ai_draft") }),
  z.object({ action: z.literal("save_spec"), description: z.string().trim().min(3).max(5000) }),
  z.object({ action: z.literal("request_sample"), supplierVendorId: z.string().min(1) }),
  z.object({ action: z.literal("decide_sample"), decision: z.enum(["approved", "rejected"]), note: z.string().max(500).optional() }),
  z.object({
    action: z.literal("issue_po"),
    supplierVendorId: z.string().optional(),
    quantity: z.number().int().min(1).optional(),
    deliveryDate: z.string().min(8),
  }),
  z.object({
    action: z.literal("advance"),
    amountPaise: z.number().int().min(1),
    method: z.enum(["wallet", "gateway"]),
    reference: z.string().max(120).optional(),
  }),
  z.object({ action: z.literal("milestone"), stage: z.enum(MILESTONE_STAGES), note: z.string().max(500).optional() }),
  z.object({
    action: z.literal("qc"),
    result: z.enum(["pass", "fail", "rework"]),
    checklist: z.array(z.object({ item: z.string().min(1).max(120), ok: z.boolean() })).max(30),
    note: z.string().max(1000).optional(),
  }),
  z.object({ action: z.literal("dispatch"), courier: z.string().min(2).max(60), awb: z.string().min(4).max(60), address: z.string().max(500).optional() }),
  z.object({
    action: z.literal("dispatch_book"),
    name: z.string().trim().min(2).max(120),
    line1: z.string().trim().min(3).max(200),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(2).max(80),
    state: z.string().trim().min(2).max(80),
    pincode: z.string().trim().regex(/^[1-9]\d{5}$/, "A six-digit pincode"),
    phone: z.string().trim().max(20).optional(),
    weightGrams: z.number().int().min(100).max(500_000),
  }),
  z.object({ action: z.literal("cancel"), reason: z.string().trim().min(3).max(500) }),
]);

export const GET = networkRoute<Params>("rfq:read", async ({ params, viewer }) =>
  successResponse(await getRfq(viewer, params.id)),
);

export const POST = networkRoute<Params>(
  "rfq:action",
  async ({ request, params, viewer, audit }) => {
    requireActive(viewer);
    const body = await validateBody(request, ActionSchema);
    const id = params.id;
    switch (body.action) {
      case "invite":
        await inviteSuppliers(viewer, id, body.supplierIds);
        return successResponse({ ok: true }, "Suppliers invited");
      case "quote": {
        const { action: _a, ...quote } = body;
        await submitQuote(viewer, id, quote);
        return successResponse({ ok: true }, "Quote sent");
      }
      case "ai_draft": {
        const result = await draftSpecWithAi(viewer, id);
        return successResponse(result, result.ok ? "Draft ready. Edit it before saving." : result.message);
      }
      case "save_spec":
        await saveSpec(viewer, id, body.description);
        return successResponse({ ok: true }, "Specification saved");
      case "request_sample":
        return successResponse({ rfq: await requestSample(viewer, id, body.supplierVendorId) }, "Sample requested");
      case "decide_sample":
        return successResponse({ rfq: await decideSample(viewer, id, body, audit()) }, `Sample ${body.decision}`);
      case "issue_po":
        return successResponse({ rfq: await issuePurchaseOrder(viewer, id, body, audit()) }, "Purchase order issued");
      case "advance":
        await payAdvance(viewer, id, body, audit());
        return successResponse({ ok: true }, "Advance recorded");
      case "milestone":
        return successResponse({ rfq: await markMilestone(viewer, id, body) }, "Production updated");
      case "qc":
        return successResponse({ rfq: await recordQc(viewer, id, body, audit()) }, `QC ${body.result}`);
      case "dispatch":
        return successResponse({ rfq: await dispatchRfq(viewer, id, body, audit()) }, "Dispatched");
      case "dispatch_book": {
        const { action: _a, ...book } = body;
        return successResponse({ rfq: await dispatchRfq(viewer, id, { book }, audit()) }, "Booked with the courier and dispatched");
      }
      case "cancel":
        return successResponse({ rfq: await cancelRfq(viewer, id, body.reason) }, "RFQ cancelled");
    }
  },
  { preset: "moderate" },
);
