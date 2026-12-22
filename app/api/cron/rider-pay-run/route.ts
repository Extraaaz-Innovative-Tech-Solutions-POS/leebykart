import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { withCronRun } from "@/lib/cron/health";
import { isDemoModeEnabled } from "@/lib/demo-mode";
import { runRiderPayRun } from "@/lib/delivery/pay-run";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The daily pay run (module spec §7): closes the day, week and month that have
 * finished in the store's delivery time zone — target bonuses, monthly
 * salaries — and drafts scheduled payouts on their days. Runs hourly so the
 * first run after local midnight does the work; every entry is keyed by its
 * rider and period, so running it again, or catching up after a missed run,
 * never pays anything twice.
 */
export const GET = withCronRun("rider-pay-run", async () => {
  if (isDemoModeEnabled()) {
    return NextResponse.json({ success: true, data: { skipped: "demo_mode" } });
  }
  await connectDB();
  return NextResponse.json({ success: true, data: await runRiderPayRun() });
});
