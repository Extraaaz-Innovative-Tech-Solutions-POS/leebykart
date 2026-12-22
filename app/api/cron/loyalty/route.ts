import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { withCronRun } from "@/lib/cron/health";
import { expireLoyaltyPoints, remindExpiringPoints } from "@/lib/loyalty/expiry";
import { notifyReleasedPoints } from "@/lib/loyalty/release-notify";
import { notifyTierChanges } from "@/lib/loyalty/tier-notify";
import { sweepTierWindow } from "@/lib/loyalty/tiers";

/**
 * Loyalty's upkeep (Phase 2): lots past their end date come off the balance,
 * customers whose points are about to end are told, profiles with points that
 * have just left the tier window are counted again so their tier follows,
 * customers whose level moved are told, and customers whose points were just
 * released are told. Hourly: an expired lot is already out of reach of a spend,
 * so the sweep only keeps the books and the shown balance to the hour.
 *
 * Releasing pending points is the other job (`/api/cron/order-rewards`), which
 * only notes what it released; the notice goes from here so that run's minute is
 * spent on releasing.
 *
 * While the store has loyalty switched off (Settings → Loyalty) the sweep and
 * the reminders wait and the other notices are dropped, each step checking for
 * itself; only the tier window is still counted, so tiers are right when it
 * comes back on.
 *
 * The steps are independent: one that fails does not stop the others, and
 * the run is then reported as failed so it shows on the dashboard.
 */
export const maxDuration = 60;

export const GET = withCronRun("loyalty", async () => {
  await connectDB();
  const result: Record<string, unknown> = {};
  let failure: unknown;
  const step = async <T,>(name: string, run: () => Promise<T>) => {
    try {
      result[name] = await run();
    } catch (error) {
      console.error(`Loyalty upkeep: ${name} failed:`, error);
      result[name] = { error: error instanceof Error ? error.message : String(error) };
      failure ??= error;
    }
  };
  await step("expired", () => expireLoyaltyPoints({ limit: 500 }));
  await step("reminders", () => remindExpiringPoints({ limit: 500 }));
  await step("tiers", () => sweepTierWindow({ limit: 2000 }));
  // After the window is counted, so a demotion it causes is told in this run.
  await step("tierNotices", () => notifyTierChanges({ limit: 500 }));
  await step("releaseNotices", () => notifyReleasedPoints({ limit: 300 }));
  if (failure) throw failure;
  return NextResponse.json({ success: true, data: result });
});
