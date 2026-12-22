import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { riderDocumentAdminView, usersById } from "@/lib/delivery/application-admin-view";
import { startOfUtcDay } from "@/lib/delivery/application-form";
import { loadOnboardingSettings, addDays } from "@/lib/delivery/onboarding-settings";
import { documentStatus } from "@/lib/delivery/rider-documents";
import { RiderDocument, type IRiderDocument } from "@/models/rider-document.model";
import { RiderProfile } from "@/models/rider-profile.model";

const FILTERS = ["attention", "expiring", "expired", "renewals", "all"] as const;

/**
 * GET /api/admin/rider-documents?filter= — riders' documents that need a look
 * (module spec §3, §19): `expiring` (inside the first reminder window),
 * `expired`, `renewals` (a renewed document waiting for a reviewer), or
 * `attention` — all three, the default. Expired first, then the soonest to expire.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:rider-documents:list" } },
  async ({ request }) => {
    await connectDB();
    const filter = request.nextUrl.searchParams.get("filter") ?? "attention";
    if (!(FILTERS as readonly string[]).includes(filter)) {
      throw new ValidationError({ filter: ["Choose attention, expiring, expired, renewals or all."] });
    }
    const now = new Date();
    const onboarding = await loadOnboardingSettings();
    const window = onboarding.documentReminderDays[0] ?? 0;
    const horizon = addDays(startOfUtcDay(now), window);

    const rows = await RiderDocument.find(
      filter === "all"
        ? {}
        : { $or: [{ "current.expiresOn": { $lte: horizon } }, { renewal: { $exists: true } }] },
    )
      .sort({ "current.expiresOn": 1, _id: 1 })
      .limit(500)
      .lean<IRiderDocument[]>();
    const wanted = rows.filter((row) => {
      if (filter === "all") return true;
      if (filter === "renewals") return Boolean(row.renewal);
      const expired = row.current.expiresOn && startOfUtcDay(now).getTime() > startOfUtcDay(row.current.expiresOn).getTime();
      if (filter === "expired") return Boolean(expired);
      if (filter === "expiring") return !expired && Boolean(row.current.expiresOn);
      return true;
    });

    const riderIds = [...new Set(wanted.map((row) => String(row.riderId)))];
    const [users, profiles] = await Promise.all([
      usersById(riderIds),
      RiderProfile.find({ userId: { $in: riderIds } })
        .select("userId documentsPausedAt")
        .lean<Array<{ userId: unknown; documentsPausedAt?: Date }>>(),
    ]);
    const paused = new Map(profiles.map((profile) => [String(profile.userId), Boolean(profile.documentsPausedAt)]));
    const items = wanted.map((row) =>
      riderDocumentAdminView(row, {
        now,
        firstReminderDays: window,
        riderName: users.get(String(row.riderId))?.name,
        riderPaused: paused.get(String(row.riderId)) ?? false,
      }),
    );
    const order = { expired: 0, under_review: 1, expiring: 2, valid: 3 } as const;
    items.sort((a, b) => order[a.status] - order[b.status] || (a.daysLeft ?? 0) - (b.daysLeft ?? 0));
    return successResponse({ items, counts: { total: items.length, byStatus: countBy(wanted.map((row) => documentStatus(row, now, window))) } });
  },
);

function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}
