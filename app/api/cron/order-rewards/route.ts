import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { withCronRun } from "@/lib/cron/health";
import { releaseDueRewards } from "@/lib/rewards/release-due-rewards";

/**
 * Loyalty's reward hold (D5): a paid order's points sit in
 * `pendingLoyaltyPoints` until every one of its consignments has been
 * delivered and has outlasted the return window a vendor payout waits out.
 * (Affiliate commission and referral rewards wait for the platform to hold the
 * shopper's money as well; loyalty points, a promise to the shopper, do not.)
 * Hourly, so a released balance never lags the hold it is waiting on by more
 * than an hour.
 *
 * The same run also retries any loyalty award that was noted at payment and
 * never happened — see `retryMissedAwards`.
 *
 * Guarded by CRON_SECRET, like every other cron here.
 */
export const maxDuration = 60;

export const GET = withCronRun("order-rewards", async () => {
  await connectDB();
  const result = await releaseDueRewards({ limit: 500 });
  return NextResponse.json({ success: true, data: result });
});
