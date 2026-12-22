import { NextResponse } from "next/server";
import { processBlogNotifications } from "@/lib/blog/blog-notifications";
import { withCronRun } from "@/lib/cron/health";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Emails the blog's subscribers about each new post that asked to notify them,
 * sharing 20 emails a minute with the account email queue, so a store's mail
 * server is not asked for thousands at a time.
 */
export const GET = withCronRun("blog-notifications", async () => {
  const data = await processBlogNotifications();
  return NextResponse.json({ success: true, data });
});
