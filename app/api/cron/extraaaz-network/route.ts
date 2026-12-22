import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { withCronRun } from "@/lib/cron/health";
import { processPendingStoreEvents } from "@/lib/extraaaz/stores/events";
import { syncTracking } from "@/lib/extraaaz/logistics";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * The network's housekeeping, every ten minutes: retry store webhooks that
 * failed or arrived before their payment, and poll the couriers so NDRs,
 * deliveries (which start the settlement hold) and RTOs land without anyone
 * opening the order.
 */
export const GET = withCronRun("extraaaz-network", async () => {
  await connectDB();
  const events = await processPendingStoreEvents(50);
  const tracking = await syncTracking(100);
  return NextResponse.json({ success: true, data: { events, tracking } });
});
