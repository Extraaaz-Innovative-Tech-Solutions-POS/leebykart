import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";
import { teamHasAny } from "@/lib/access/team-permissions";
import { connectDB } from "@/lib/db";
import { applicationDetail } from "@/lib/delivery/application-admin-view";
import { loadApplicationForm } from "@/lib/delivery/application-form-data";
import { deliveryCopy, storeLocale } from "@/lib/delivery/copy";
import { RiderApplication, type IRiderApplication } from "@/models/rider-application.model";
import { RiderInvite, type IRiderInvite } from "@/models/rider-invite.model";

/**
 * GET /api/admin/rider-applications/[id] — one application for the reviewer
 * (module spec §3, §19): the applicant, their answers laid out by the form,
 * their documents with the links that open them, every round of review, and
 * what an approval offers (branches, zones, pay plans) and starts from. The
 * files are never in it: each document's `url` is a route of the dashboard
 * that opens it through a short-lived link.
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:rider-applications:detail" } },
  async ({ params, session, team }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Application");
    await connectDB();
    const application = await RiderApplication.findById(params.id).lean<IRiderApplication | null>();
    if (!application) throw new NotFoundError("Application");
    const [form, say, invite] = await Promise.all([
      loadApplicationForm(),
      storeLocale().then(deliveryCopy),
      application.inviteId ? RiderInvite.findById(application.inviteId).lean<IRiderInvite | null>() : null,
    ]);
    return successResponse(
      await applicationDetail(
        application,
        form,
        say,
        { id: session.user.id, mayReview: !team || teamHasAny(team, [A.REVIEW_RIDER_APPLICATIONS]) },
        invite,
      ),
    );
  },
);
