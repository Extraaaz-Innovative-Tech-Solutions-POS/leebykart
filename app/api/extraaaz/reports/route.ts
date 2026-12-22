import { ValidationError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { exportResponse, paiseToRupees, type Sheet } from "@/lib/extraaaz/export";
import { aiCostReport, auditReport, branchReport, networkDashboard, reportFilters, REPORTS, supplierReport, type ReportKind } from "@/lib/extraaaz/reports";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

function parseDate(value?: string, endOfDay = false) {
  if (!value) return undefined;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return undefined;
  if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(value)) d.setUTCHours(23, 59, 59, 999);
  return d;
}

const pct = (rate: number) => Math.round(rate * 1000) / 10;

/** Tree-scoped network reports (phase 9) as JSON, CSV or Excel. */
export const GET = networkRoute("reports:read", async ({ request, viewer }) => {
  if (searchParam(request, "filters")) return successResponse(await reportFilters(viewer));
  const report = (searchParam(request, "report") ?? "dashboard") as ReportKind;
  if (!REPORTS.includes(report)) throw new ValidationError({ report: [`One of ${REPORTS.join(", ")}`] });
  const range = {
    from: parseDate(searchParam(request, "from")),
    to: parseDate(searchParam(request, "to"), true),
    organisationId: searchParam(request, "organisationId"),
    categoryId: searchParam(request, "categoryId"),
    carrier: searchParam(request, "carrier"),
  };
  const format = searchParam(request, "format");

  let rows: unknown;
  let sheet: Sheet;
  switch (report) {
    case "dashboard": {
      const d = await networkDashboard(viewer, range);
      rows = d;
      sheet = {
        name: "Dashboard",
        columns: ["Measure", "Value"],
        rows: [
          ["Orders", d.orders],
          ["Active sellers", d.activeSellers],
          ["GMV (₹)", paiseToRupees(d.gmvPaise)],
          ["Seller margin (₹)", paiseToRupees(d.sellerMarginPaise)],
          ["Average order (₹)", paiseToRupees(d.averageOrderPaise)],
          ["COD share %", pct(d.codShare)],
          ["Delivered", d.delivered],
          ["Returned (RTO)", d.returned],
          ["RTO rate %", pct(d.rtoRate)],
          ["Orders in exception", d.exceptions],
          ["Network commission (₹)", paiseToRupees(d.commissionPaise)],
          ...Object.entries(d.byStatus).map(([status, count]) => [`Status: ${status}`, count]),
        ],
      };
      break;
    }
    case "suppliers": {
      const r = await supplierReport(viewer, range);
      rows = r;
      sheet = {
        name: "Supplier performance",
        columns: ["Supplier", "Orders", "Units", "Value at cost (₹)", "Cancelled", "Shipments", "Delivered", "RTO", "RTO rate %", "Avg days allocation to AWB"],
        rows: r.map((x) => [x.name, x.orders, x.units, paiseToRupees(x.valuePaise), x.cancelled, x.shipments, x.delivered, x.rto, pct(x.rtoRate), x.averageDispatchDays]),
      };
      break;
    }
    case "franchises":
    case "distributors": {
      const r = await branchReport(viewer, range, report === "franchises" ? "franchise" : "distributor");
      rows = r;
      sheet = {
        name: report === "franchises" ? "Franchise performance" : "Distributor performance",
        columns: ["Branch", "Orders", "GMV (₹)", "Sellers", "Delivered", "RTO", "RTO rate %", "Commission (₹)"],
        rows: r.map((x) => [x.name, x.orders, paiseToRupees(x.gmvPaise), x.sellers, x.delivered, x.rto, pct(x.rtoRate), paiseToRupees(x.commissionPaise)]),
      };
      break;
    }
    case "ai": {
      const r = await aiCostReport(viewer, searchParam(request, "month"));
      rows = r;
      const features = [...new Set(r.flatMap((x) => Object.keys(x.byFeature)))].sort();
      sheet = {
        name: "AI usage",
        columns: ["Organisation", "Month", "Calls", "Refused (cap)", "Cap", ...features],
        rows: r.map((x) => [x.name, x.month, x.calls, x.refused, x.cap, ...features.map((f) => x.byFeature[f] ?? 0)]),
      };
      break;
    }
    case "audit": {
      const r = await auditReport(viewer, range);
      rows = r;
      sheet = {
        name: "Audit",
        columns: ["When", "Action", "Resource", "ID", "Name", "By", "Role", "Summary", "OK"],
        rows: r.map((x) => [new Date(x.at).toISOString(), x.action, x.resource, x.resourceId, x.resourceName, x.by, x.role, x.summary, x.success ? "yes" : "no"]),
      };
      break;
    }
  }

  if (format) return exportResponse(sheet, format, `network-${report}`);
  return successResponse({ report, rows, sheet });
});
