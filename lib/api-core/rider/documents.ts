import { DOCUMENT_REASONS, MyDocuments, RenewDocumentForm, RiderDocument } from "@/contracts/mobile/rider/v1/documents";
import { defineRoute } from "@/lib/api-core/registry";
import { deliveryCopy } from "@/lib/delivery/copy";
import { presentMyDocuments, presentRiderDocument } from "@/lib/delivery/application-view";
import { loadOnboardingSettings } from "@/lib/delivery/onboarding-settings";
import { requireActiveRider } from "@/lib/delivery/rider-authz";
import { listRiderDocuments, uploadRenewal } from "@/lib/delivery/rider-documents";
import { APP_UPLOAD_BODY_BYTES } from "@/lib/media-upload/shopper-uploads";
import { User } from "@/models/user.model";

const reasons = { values: DOCUMENT_REASONS };

/**
 * GET /me/documents: the rider's documents with their expiry and status
 * (module spec §3). A rider paused for an expired document sees `paused`.
 */
export const riderDocumentListRoute = defineRoute({
  id: "me.documents.list",
  method: "GET",
  path: "/me/documents",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:me:documents", preset: "lenient" },
  demo: "default",
  output: MyDocuments,
  handler: async ({ session, locale }) => {
    const rider = await requireActiveRider(session);
    const [documents, onboarding, say] = await Promise.all([
      listRiderDocuments(rider.userId),
      loadOnboardingSettings(),
      deliveryCopy(locale),
    ]);
    return presentMyDocuments(documents, {
      now: new Date(),
      firstReminderDays: onboarding.documentReminderDays[0] ?? 0,
      say,
      paused: rider.documentsPaused,
    });
  },
});

/**
 * POST /me/documents/{key}: the renewed document and its new expiry date. It
 * waits for a reviewer, and until one accepts it the document counts as it
 * was. A form request, so no Idempotency-Key; sending it again replaces the
 * one still waiting.
 */
export const riderDocumentRenewRoute = defineRoute({
  id: "me.documents.renew",
  method: "POST",
  path: "/me/documents/{key}",
  auth: "user",
  cache: { kind: "private" },
  status: 201,
  rateLimit: { bucket: "rider:me:documents-renew", preset: "moderate" },
  demo: "block-mutations",
  form: { maxBytes: APP_UPLOAD_BODY_BYTES, files: ["file"] },
  reasons,
  input: RenewDocumentForm,
  output: RiderDocument,
  handler: async ({ session, input, params, locale }) => {
    const rider = await requireActiveRider(session);
    const user = await User.findById(rider.userId).select("name").lean<{ name?: string } | null>();
    const [document, onboarding, say] = await Promise.all([
      uploadRenewal({
        riderId: rider.userId,
        riderName: user?.name,
        key: params.key,
        file: input.file,
        expiresOn: input.expiresOn,
      }),
      loadOnboardingSettings(),
      deliveryCopy(locale),
    ]);
    return presentRiderDocument(document, {
      now: new Date(),
      firstReminderDays: onboarding.documentReminderDays[0] ?? 0,
      say,
    });
  },
});
