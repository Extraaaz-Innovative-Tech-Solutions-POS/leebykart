import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { withCronRun } from "@/lib/cron/health";
import { isDemoModeEnabled } from "@/lib/demo-mode";
import { runDocumentSweep } from "@/lib/delivery/rider-documents";
import { runDeliveryRetention } from "@/lib/delivery/retention";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The rider paperwork sweep (module spec §3, §20). Riders and reviewers are
 * reminded before a document expires (30 and 7 days, as the store set them)
 * and once when it has; a rider with a needed-for-work document expired is
 * paused, and one whose renewal was accepted is freed. Then what is no longer
 * needed is deleted: the files of applications that were rejected or withdrawn
 * once their retention days are over, proof photos after 90 days, and uploads
 * nobody used. Each reminder is claimed before it is sent and each file is
 * deleted before its record is marked done, so running it again — or catching
 * up after a missed run — never sends or deletes anything twice.
 */
export const GET = withCronRun("rider-documents", async () => {
  if (isDemoModeEnabled()) {
    return NextResponse.json({ success: true, data: { skipped: "demo_mode" } });
  }
  await connectDB();
  const documents = await runDocumentSweep();
  const retention = await runDeliveryRetention();
  return NextResponse.json({ success: true, data: { documents, retention } });
});
