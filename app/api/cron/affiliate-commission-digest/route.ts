import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { withCronRun } from "@/lib/cron/health";
import { runWeeklyAffiliateCommissionDigest } from "@/lib/affiliate/commission-digest";

/**
 * Summarizes the week's newly-approved affiliate commissions into one
 * notification per affiliate and currency (P4-2 spec) — see
 * lib/affiliate/commission-digest.ts's `runWeeklyAffiliateCommissionDigest`.
 * Weekly; claims the rows it summarizes before notifying, so a retry never
 * double-counts.
 */
export const runtime = "nodejs";
export const maxDuration = 60;

export const GET = withCronRun("affiliate-commission-digest", async () => {
  await connectDB();
  const outcome = await runWeeklyAffiliateCommissionDigest({ budgetMs: 45_000 });
  return NextResponse.json({
    success: true,
    data: {
      affiliatesNotified: outcome.affiliatesNotified,
      rowsDigested: outcome.rowsDigested,
      stoppedEarly: outcome.stoppedEarly,
    },
  });
});
