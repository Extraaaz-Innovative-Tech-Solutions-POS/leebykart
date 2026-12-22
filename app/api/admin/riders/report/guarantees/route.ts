import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { buildGuaranteeReport } from "@/lib/delivery/guarantees";
import { periodBounds, resolveTimeZone } from "@/lib/delivery/periods";
import { getSettings } from "@/models/settings.model";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

/**
 * GET /api/admin/riders/report/guarantees?from=2026-10-01&to=2026-10-31 —
 * the minimum guarantees paid (PLAN §6.2 M2b), by window and by rider. The
 * days are the store's own, both ends included, and a top-up counts on the day
 * it was posted; the default is the last 30 days. For people who can see rider pay.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:riders:report:guarantees", preset: "moderate" } },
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
    return successResponse({ from: fromDay, to: toDay, ...(await buildGuaranteeReport({ from, to })) });
  },
);
