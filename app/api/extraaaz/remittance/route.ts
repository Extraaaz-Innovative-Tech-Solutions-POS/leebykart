import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { codAgeing, recordRemittance } from "@/lib/extraaaz/logistics";
import { exportResponse, paiseToRupees } from "@/lib/extraaaz/export";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

const BodySchema = z.object({
  rows: z
    .array(
      z.object({
        awb: z.string().trim().min(3).max(60),
        amountPaise: z.number().int().positive(),
        reference: z.string().trim().min(2).max(120),
      }),
    )
    .min(1)
    .max(500),
});

/** COD still owed by couriers, aged since delivery (FR-29). */
export const GET = networkRoute("remittance:read", async ({ request, viewer }) => {
  const ageing = await codAgeing(viewer);
  const format = searchParam(request, "format");
  if (format) {
    return exportResponse(
      {
        name: "COD ageing",
        columns: ["Order", "AWB", "Courier", "Delivered", "Open (₹)", "Age (days)"],
        rows: ageing.rows.map((r) => [r.number, r.awb, r.carrier, r.deliveredAt.toISOString().slice(0, 10), paiseToRupees(r.openPaise), r.bucket]),
      },
      format,
      "cod-ageing",
    );
  }
  return successResponse(ageing);
});

export const POST = networkRoute(
  "remittance:write",
  async ({ request, viewer, audit }) => {
    const body = await validateBody(request, BodySchema);
    const results = await recordRemittance(viewer, body.rows, audit());
    const ok = results.filter((r) => r.ok).length;
    return successResponse({ results }, `Recorded ${ok} of ${results.length} parcel(s)`);
  },
  { preset: "strict" },
);
