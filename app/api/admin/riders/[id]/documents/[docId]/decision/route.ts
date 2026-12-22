import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { riderDocumentAdminView } from "@/lib/delivery/application-admin-view";
import { loadOnboardingSettings } from "@/lib/delivery/onboarding-settings";
import { decideRenewal } from "@/lib/delivery/rider-documents";

const Body = z.object({
  decision: z.enum(["accept", "reject"]),
  /** Required to reject: the rider is told why. */
  note: z.string().trim().max(1000).optional(),
});

/**
 * POST /api/admin/riders/[id]/documents/[docId]/decision — accept or reject a
 * renewed document (module spec §3, §19). Accepting makes it the rider's
 * document and lifts the pause if nothing else needed for work has expired.
 */
export const POST = withApi<{ id: string; docId: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:document-decision" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    const body = await validateBody(request, Body);
    const document = await decideRenewal({
      riderId: params.id,
      documentId: params.docId,
      accept: body.decision === "accept",
      note: body.note,
      reviewerId: session.user.id,
      audit: createAuditContext(request, session),
    });
    const onboarding = await loadOnboardingSettings();
    return successResponse(
      riderDocumentAdminView(document, { now: new Date(), firstReminderDays: onboarding.documentReminderDays[0] ?? 0 }),
      body.decision === "accept" ? "Renewal accepted" : "Renewal rejected",
    );
  },
);
