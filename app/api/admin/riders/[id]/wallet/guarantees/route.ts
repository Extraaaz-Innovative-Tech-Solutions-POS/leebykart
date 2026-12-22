import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { riderGuaranteeWindows } from "@/lib/delivery/guarantees";
import { periodBounds, periodKey, resolveTimeZone } from "@/lib/delivery/periods";
import { getSettings } from "@/models/settings.model";

/**
 * GET /api/admin/riders/[id]/wallet/guarantees — the guarantee windows of the
 * rider's pay plan this week (Monday to Sunday, store time): how far each is
 * met, and what was topped up for the ones that closed. For whoever may see
 * rider pay.
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:wallet:guarantees" } },
  async ({ params }) => {
    const { id } = params;
    if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Rider");
    const settings = await getSettings();
    const timeZone = resolveTimeZone(settings.delivery?.timeZone);
    const now = new Date();
    const week = periodBounds("week", periodKey("week", now, timeZone), timeZone);
    return successResponse(await riderGuaranteeWindows(id, week.start, week.end, now));
  },
);
