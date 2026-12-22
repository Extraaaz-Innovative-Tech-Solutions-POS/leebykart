import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { loadVisibleOrder } from "@/lib/extraaaz/orders";
import {
  cancelByViewer,
  clearException,
  NDR_ACTIONS,
  overrideRtoScore,
  quoteShipment,
  receiveRto,
  shipShipment,
  workNdr,
} from "@/lib/extraaaz/logistics";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

type Params = { id: string };

const BodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ship"), shipmentId: z.string().min(1), rateId: z.string().max(200).optional() }),
  z.object({ action: z.literal("ndr"), ndrAction: z.enum(NDR_ACTIONS), note: z.string().trim().max(1000).optional() }),
  z.object({ action: z.literal("receive_rto"), shipmentId: z.string().min(1) }),
  z.object({ action: z.literal("cancel"), reason: z.string().trim().min(3).max(500) }),
  z.object({ action: z.literal("clear_exception"), note: z.string().trim().max(500).default("") }),
  z.object({ action: z.literal("rto_score"), score: z.number().min(0).max(100), note: z.string().trim().max(300).default("") }),
]);

export const GET = networkRoute<Params>("orders:read", async ({ request, params, viewer }) => {
  const order = await loadVisibleOrder(viewer, params.id);
  const quoteFor = searchParam(request, "quote");
  if (quoteFor) return successResponse({ order, quote: await quoteShipment(viewer, params.id, quoteFor) });
  return successResponse({ order });
});

export const POST = networkRoute<Params>(
  "orders:write",
  async ({ request, params, viewer, audit }) => {
    const body = await validateBody(request, BodySchema);
    switch (body.action) {
      case "ship":
        return successResponse(await shipShipment(viewer, params.id, body.shipmentId, { rateId: body.rateId }, audit()), "Parcel booked");
      case "ndr":
        await workNdr(viewer, params.id, { action: body.ndrAction, note: body.note }, audit());
        return successResponse({ ok: true }, "NDR updated");
      case "receive_rto":
        await receiveRto(viewer, params.id, body.shipmentId, audit());
        return successResponse({ ok: true }, "Return received and restocked");
      case "cancel": {
        const result = await cancelByViewer(viewer, params.id, body.reason, audit());
        return successResponse(result, result.cancelled ? "Order cancelled" : "Already dispatched: work it as a return");
      }
      case "clear_exception":
        await clearException(viewer, params.id, body.note, audit());
        return successResponse({ ok: true }, "Exception cleared");
      case "rto_score":
        await overrideRtoScore(viewer, params.id, body.score, body.note, audit());
        return successResponse({ ok: true }, "RTO score saved");
    }
  },
  { preset: "strict" },
);
