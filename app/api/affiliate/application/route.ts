import "server-only";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { successResponse } from "@/lib/api/response";
import { ConflictError } from "@/lib/api/errors";
import { getSettings } from "@/models/settings.model";
import { normalizeAffiliateSettings } from "@/lib/affiliate/settings";
import { normalizeContentPagesSettings } from "@/lib/site-config/content-pages-config";
import {
  AffiliateApplicationSchema,
  resolveAffiliateApplicationEligibility,
  submitAffiliateApplication,
} from "@/lib/affiliate/applications";
import { createAuditContext, auditCreate } from "@/lib/audit";
import { notifyAdminsNewAffiliateApplication, notifyAffiliateApplicationReceived } from "@/lib/notifications/notifications";
import { afterResponse } from "@/lib/after-response";

/**
 * POST /api/affiliate/application
 *
 * The one entry point into the program: apply, or re-apply after a stale
 * rejection (same row, see `submitAffiliateApplication`). Refused while the
 * program is off or closed, so a direct call cannot bypass what `/affiliate`
 * already tells a visitor.
 */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "affiliate:apply", preset: "strict" } },
  async ({ request, session }) => {
    const settings = await getSettings();
    const affiliateSettings = normalizeAffiliateSettings(settings.affiliate);
    if (!affiliateSettings.enabled || !affiliateSettings.applicationsOpen) {
      throw new ConflictError("The affiliate program is not accepting applications right now.");
    }

    const eligibility = await resolveAffiliateApplicationEligibility(session.user);
    if (!eligibility.ok) {
      if (eligibility.reason === "staff_or_admin") {
        throw new ConflictError("Staff and administrators cannot apply to the affiliate program.");
      }
      if (eligibility.reason === "cooldown") {
        throw new ConflictError(
          `You can apply again on ${eligibility.retryAt?.toISOString() ?? "a later date"}.`,
        );
      }
      throw new ConflictError("You have already applied to the affiliate program.");
    }

    const input = await validateBody(request, AffiliateApplicationSchema);
    const contentPages = normalizeContentPagesSettings(settings.contentPages);
    // The terms page's last save; "default" while it still shows the text the
    // store started with, which has no save to name it by.
    const termsVersion = contentPages["affiliate-terms"].updatedAt || "default";

    const affiliate = await submitAffiliateApplication(session.user.id, input, termsVersion);
    const affiliateId = String(affiliate._id);

    const auditContext = createAuditContext(request, session);
    await auditCreate(auditContext, "affiliate", affiliateId, {
      status: affiliate.status,
      country: input.country,
    }, session.user.name || session.user.email || undefined);

    afterResponse(() =>
      Promise.allSettled([
        notifyAdminsNewAffiliateApplication(
          {
            affiliateId,
            applicantName: session.user.name ?? undefined,
            applicantEmail: session.user.email ?? undefined,
            submittedAt: affiliate.application.acceptedAt || new Date(),
          },
          { settings },
        ),
        notifyAffiliateApplicationReceived(
          {
            affiliateId,
            userId: session.user.id,
            acceptedAt: affiliate.application.acceptedAt || new Date(),
          },
          { settings },
        ),
      ]),
    );

    return successResponse({ status: affiliate.status }, "Application submitted", 201);
  },
);
