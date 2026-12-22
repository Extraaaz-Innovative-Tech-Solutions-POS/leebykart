import type { NextRequest } from "next/server";
import { POST as receiveShiprocketCallback } from "../shiprocket/route";

export const runtime = "nodejs";

/**
 * Shiprocket tracking callbacks, at a path Shiprocket's panel will save.
 *
 * Their panel refuses a webhook URL containing "shiprocket", "kartrocket",
 * "sr" or "kr" ("Address not allowed"), so `/api/webhooks/carriers/shiprocket`
 * — the URL the settings screen used to hand out — could never be entered
 * there. This is the same receiver under a name without them, and the one the
 * settings screen shows; the old path stays for anything already calling it.
 */
export function POST(request: NextRequest) {
  return receiveShiprocketCallback(request);
}
