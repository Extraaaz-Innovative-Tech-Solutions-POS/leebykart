import {
  AffiliateApplicationRequest,
  AffiliateApplicationResult,
  AFFILIATE_REASONS,
} from "@/contracts/mobile/shop/v1/affiliate";
import {
  resolveAffiliateApplicationEligibility,
  submitAffiliateApplication,
} from "@/lib/affiliate/applications";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { shopAppAuditContext } from "@/lib/api-core/shop/audit-context";
import { auditCreate } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { normalizeAffiliateSettings } from "@/lib/affiliate/settings";
import { notifyAdminsNewAffiliateApplication, notifyAffiliateApplicationReceived } from "@/lib/notifications/notifications";
import { normalizeContentPagesSettings } from "@/lib/site-config/content-pages-config";
import { getSettings } from "@/models/settings.model";

/**
 * POST /affiliate/application: apply, or re-apply after a stale rejection —
 * the website's own `/api/affiliate/application`, same eligibility rules,
 * same one-row-per-person model. `Idempotency-Key` is required so a
 * double-tap on the app's submit button cannot fire the admin and applicant
 * emails twice.
 */
export const affiliateApplicationRoute = defineRoute({
  id: "affiliate.application.create",
  method: "POST",
  path: "/affiliate/application",
  auth: "user",
  cache: { kind: "private" },
  status: 201,
  rateLimit: { bucket: "affiliate:apply", preset: "strict" },
  demo: "block-mutations",
  idempotency: "required",
  reasons: { values: AFFILIATE_REASONS },
  input: AffiliateApplicationRequest,
  output: AffiliateApplicationResult,
  handler: async ({ input, session, client, locale, requestId, defer }) => {
    await connectDB();
    const settings = await getSettings();
    const affiliateSettings = normalizeAffiliateSettings(settings.affiliate);
    if (!affiliateSettings.enabled || !affiliateSettings.applicationsOpen) {
      throw new MobileApiError(409, "CONFLICT", "The affiliate program is not accepting applications right now.", {
        reason: "PROGRAM_CLOSED",
      });
    }

    const eligibility = await resolveAffiliateApplicationEligibility(session.user);
    if (!eligibility.ok) {
      if (eligibility.reason === "cooldown") {
        throw new MobileApiError(
          409,
          "CONFLICT",
          `You can apply again on ${eligibility.retryAt?.toISOString() ?? "a later date"}.`,
          { reason: "COOLDOWN", details: { retryAt: eligibility.retryAt?.toISOString() } },
        );
      }
      // "staff_or_admin" never reaches the shopper app's own session, so the
      // remaining real case here is "already_applied" (pending, approved,
      // suspended or banned already has a row).
      throw new MobileApiError(409, "CONFLICT", "You have already applied to the affiliate program.", {
        reason: "ALREADY_APPLIED",
      });
    }

    const contentPages = normalizeContentPagesSettings(settings.contentPages);
    const termsVersion = contentPages["affiliate-terms"].updatedAt;
    const affiliate = await submitAffiliateApplication(session.user.id, input, termsVersion);
    const affiliateId = String(affiliate._id);

    const audit = shopAppAuditContext({
      session,
      client,
      requestId,
      locale,
      method: "POST",
      path: "/affiliate/application",
    });
    await auditCreate(audit, "affiliate", affiliateId, {
      status: affiliate.status,
      country: input.country,
    }, session.user.name || session.user.email || undefined);

    defer(() =>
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

    return { status: affiliate.status };
  },
});
