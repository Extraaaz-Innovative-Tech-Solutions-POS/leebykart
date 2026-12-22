import { successResponse } from "@/lib/api/response";
import { listNdrQueue, rtoReport } from "@/lib/extraaaz/logistics";
import { exportResponse } from "@/lib/extraaaz/export";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

export const GET = networkRoute("ndr:read", async ({ request, viewer }) => {
  if (searchParam(request, "report") === "rto") {
    const rows = await rtoReport(viewer);
    const format = searchParam(request, "format");
    if (format) {
      return exportResponse(
        {
          name: "RTO by courier and pincode",
          columns: ["Courier", "Pincode", "Shipped", "Delivered", "RTO", "RTO rate %"],
          rows: rows.map((r) => [r.carrier, r.pincode, r.shipped, r.delivered, r.rto, Math.round(r.rtoRate * 1000) / 10]),
        },
        format,
        "rto-report",
      );
    }
    return successResponse({ rows });
  }
  return successResponse({ orders: await listNdrQueue(viewer) });
});
