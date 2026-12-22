import { withApi } from "@/lib/api/handler";
import { ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { buildCsv, csvResponse } from "@/lib/finance/csv";
import { summarizeYearlyAffiliatePayouts } from "@/lib/affiliate/payouts";

/**
 * One row per affiliate and currency: the total paid in a calendar year, for
 * the affiliate's own tax filing (P4-2 spec) — see
 * lib/affiliate/payouts.ts's `summarizeYearlyAffiliatePayouts`. Same gate as
 * the draft batch export (lib/access/team-route-permissions.ts's
 * `/api/admin/affiliates/payouts/export` prefix): unmasked money totals, not
 * just viewing the list.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:affiliate-payouts:export-yearly", preset: "lenient" } },
  async ({ request }) => {
    const yearParam = new URL(request.url).searchParams.get("year");
    const year = yearParam ? Number(yearParam) : new Date().getUTCFullYear();
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new ValidationError({ year: ["Choose a valid year"] });
    }

    await connectDB();
    const totals = await summarizeYearlyAffiliatePayouts(year);

    const headers = ["Affiliate", "Email", "Currency", "Total paid", "Year"];
    const csvRows = totals.map((entry) => [entry.name, entry.email, entry.currency, entry.total, year]);

    return csvResponse(`affiliate-payouts-${year}.csv`, buildCsv(headers, csvRows));
  },
);
