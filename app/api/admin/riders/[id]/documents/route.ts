import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { riderDocumentAdminView, usersById } from "@/lib/delivery/application-admin-view";
import { loadOnboardingSettings } from "@/lib/delivery/onboarding-settings";
import { listRiderDocuments } from "@/lib/delivery/rider-documents";
import { RiderProfile } from "@/models/rider-profile.model";

/**
 * GET /api/admin/riders/[id]/documents — the Documents tab of a rider's page
 * (module spec §2, §3): each document with its expiry date, state and history,
 * the links that open the files, and a renewal waiting for review.
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:documents" } },
  async ({ params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Rider");
    await connectDB();
    const profile = await RiderProfile.findOne({ userId: params.id })
      .select("userId documentsPausedAt")
      .lean<{ documentsPausedAt?: Date } | null>();
    if (!profile) throw new NotFoundError("Rider");
    const [documents, onboarding, users] = await Promise.all([
      listRiderDocuments(params.id),
      loadOnboardingSettings(),
      usersById([params.id]),
    ]);
    const now = new Date();
    const riderName = users.get(params.id)?.name;
    return successResponse({
      paused: Boolean(profile.documentsPausedAt),
      items: documents.map((document) =>
        riderDocumentAdminView(document, {
          now,
          firstReminderDays: onboarding.documentReminderDays[0] ?? 0,
          riderName,
          riderPaused: Boolean(profile.documentsPausedAt),
        }),
      ),
    });
  },
);
