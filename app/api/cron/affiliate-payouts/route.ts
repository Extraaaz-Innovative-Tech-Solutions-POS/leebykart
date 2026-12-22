import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { withCronRun } from "@/lib/cron/health";
import { runScheduledAffiliatePayouts } from "@/lib/affiliate/payouts";

/**
 * Draws up every eligible affiliate's monthly payout on `payoutDayOfMonth`
 * (P1-4, D3) — see lib/affiliate/payouts.ts's `runScheduledAffiliatePayouts`.
 * Daily; a day that is not the payout day (or its catch-up window) does
 * nothing, and a second run the same day creates nothing new.
 *
 * Pending `FinanceOperation` recovery and ledger healing for affiliate
 * payouts are NOT duplicated here: the daily `finance` cron
 * (app/api/cron/finance) already calls `recoverFinanceOperations` and
 * `reconcileRecentLedger` generically, and this session's additions to
 * lib/finance/ledger-reconcile.ts teach it the affiliate-payout source —
 * exactly how the vendor-payouts cron relies on that same cron rather than
 * recovering operations itself.
 */
export const runtime = "nodejs";
export const maxDuration = 60;

export const GET = withCronRun("affiliate-payouts", async () => {
  await connectDB();
  const outcome = await runScheduledAffiliatePayouts({ budgetMs: 45_000 });
  if (outcome.skipped.length > 0) {
    console.info("Scheduled affiliate payouts skipped:", JSON.stringify(outcome.skipped.slice(0, 50)));
  }
  if (outcome.created.length > 0 && outcome.dueDay) {
    const { notifyAdminsAffiliatePayoutDraftsReady } = await import("@/lib/notifications/notifications");
    await notifyAdminsAffiliatePayoutDraftsReady({
      dueDay: outcome.dueDay,
      createdCount: outcome.created.length,
    });
  }
  return NextResponse.json({
    success: true,
    data: { created: outcome.created.length, skipped: outcome.skipped.length, stoppedEarly: outcome.stoppedEarly },
  });
});
