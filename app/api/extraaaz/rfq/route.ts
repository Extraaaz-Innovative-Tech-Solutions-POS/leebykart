import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { requireActive } from "@/lib/extraaaz/access";
import { createRfq, listRfqs, rfqConversion } from "@/lib/extraaaz/rfq";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";
import { RFQ_STATUSES } from "@/lib/extraaaz/rfq-rules";
import { Vendor } from "@/models/vendor.model";

const CreateSchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(5000).optional(),
  techPackUrl: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  photos: z.array(z.string().url()).max(10).optional(),
  quantity: z.number().int().min(1).max(1_000_000),
  branding: z
    .object({
      logo: z.boolean().optional(),
      labels: z.boolean().optional(),
      packaging: z.boolean().optional(),
      notes: z.string().max(1000).optional(),
    })
    .optional(),
  targetDate: z.string().optional(),
  supplierIds: z.array(z.string()).max(20).optional(),
});

export const GET = networkRoute("rfq:list", async ({ request, viewer }) => {
  if (searchParam(request, "suppliers")) {
    const suppliers = await Vendor.find({ "network.kind": "supplier", "network.suspendedAt": null })
      .select("_id storeName")
      .sort({ storeName: 1 })
      .limit(300)
      .lean();
    return successResponse({ suppliers });
  }
  const status = searchParam(request, "status");
  const [rfqs, conversion] = await Promise.all([
    listRfqs(viewer, { status: status && (RFQ_STATUSES as readonly string[]).includes(status) ? status : undefined }),
    rfqConversion(viewer),
  ]);
  return successResponse({ rfqs, conversion });
});

export const POST = networkRoute(
  "rfq:create",
  async ({ request, viewer, audit }) => {
    requireActive(viewer);
    const body = await validateBody(request, CreateSchema);
    return successResponse({ rfq: await createRfq(viewer, body, audit()) }, "RFQ raised", 201);
  },
  { preset: "strict" },
);
