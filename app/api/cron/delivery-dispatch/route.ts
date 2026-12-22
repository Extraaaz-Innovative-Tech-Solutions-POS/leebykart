import { NextResponse } from "next/server";
import { withCronRun } from "@/lib/cron/health";
import { isDemoModeEnabled } from "@/lib/demo-mode";
import { createJobsForReadyConsignments, runDispatchPass } from "@/lib/delivery/auto-dispatch";
import { reconcileCancelledConsignments } from "@/lib/delivery/cancellation";
import { refundUndeliveredTips } from "@/lib/delivery/tips";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The dispatch safety sweep (every minute). A job is normally created in the
 * request that moves a consignment to Processing, and the engine runs on the
 * events of Delivery v2 (lib/delivery/dispatch-triggers.ts); this catches what
 * they missed. First, jobs follow their orders: a job nobody has
 * picked up is cancelled with a cancelled order, and a rider carrying a
 * cancelled order's parcel is told to bring it back (this runs whether or not
 * delivery is switched on), and a rider tip held for a parcel that will not go
 * with a store rider goes back to the customer. Then a delivery job for every
 * consignment that reached Processing and a store rider may carry, so the board
 * fills itself while Settings → Delivery is on (unless it is set to create jobs only by
 * hand), paging through every order with a cursor. Then the engine works each
 * branch with a waiting job, one run per branch at a time (a lease). Assignment
 * stays with a dispatcher, or their "Run auto-assign",
 * unless auto-assign is on: then each waiting job is offered to the best
 * eligible rider on duty, and dispatchers are told of any nobody can take.
 */
export const GET = withCronRun("delivery-dispatch", async () => {
  if (isDemoModeEnabled()) {
    return NextResponse.json({ success: true, data: { skipped: "demo_mode" } });
  }
  const reconciled = await reconcileCancelledConsignments();
  const tips = await refundUndeliveredTips();
  const created = await createJobsForReadyConsignments();
  const dispatch = await runDispatchPass();
  return NextResponse.json({ success: true, data: { ...created, ...reconciled, tips, dispatch } });
});
