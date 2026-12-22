import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { csvFileResponse } from "@/lib/catalog/csv";
import { buildRiderReport, riderReportCsv } from "@/lib/delivery/reports";
import { periodBounds, resolveTimeZone } from "@/lib/delivery/periods";
import { getSettings } from "@/models/settings.model";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

/**
 * GET /api/admin/riders/report?from=2026-10-01&to=2026-10-31&riderId=&format=csv
 * — per rider: deliveries, success rate, failure reasons, km, earnings by type,
 * tips, cash in and out and payouts (module spec §12, §19). The days are the
 * store's own (Settings → Delivery → time zone), both ends included; the
 * default is the last 30 days. For people who can see rider pay.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:riders:report", preset: "moderate" } },
  async ({ request }) => {
    const search = request.nextUrl.searchParams;
    const settings = await getSettings();
    const timeZone = resolveTimeZone(settings.delivery?.timeZone);

    const day = (name: string, fallback: Date) => {
      const value = search.get(name);
      if (!value) return fallback.toISOString().slice(0, 10);
      if (!DAY.test(value)) throw new ValidationError({ [name]: ["Use a date like 2026-10-31."] });
      return value;
    };
    const today = new Date();
    const toDay = day("to", today);
    const fromDay = day("from", new Date(today.getTime() - 29 * 24 * 60 * 60 * 1000));
    const from = periodBounds("day", fromDay, timeZone).start;
    const to = periodBounds("day", toDay, timeZone).end;
    if (!(from < to)) throw new ValidationError({ from: ["The start must be before the end."] });
    if (to.getTime() - from.getTime() > MAX_DAYS * 24 * 60 * 60 * 1000) {
      throw new ValidationError({ from: ["Choose at most a year."] });
    }

    const report = await buildRiderReport({ from, to, riderId: search.get("riderId") || undefined });
    if (search.get("format") === "csv") {
      return csvFileResponse(`rider-report-${fromDay}-to-${toDay}.csv`, riderReportCsv(report));
    }
    return successResponse(report);
  },
);
