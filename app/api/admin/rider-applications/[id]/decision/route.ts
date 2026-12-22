import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { createAuditContext } from "@/lib/audit";
import { decideApplication } from "@/lib/delivery/application-review";

const Note = z.object({ key: z.string().trim().min(1).max(80), note: z.string().trim().min(1).max(1000) });

const Body = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("approve"),
    /** The store's branches the rider works at; none means no branch limit. */
    branchIds: z.array(z.string().max(40)).max(50).default([]),
    /** The delivery zones they cover; none means no zone limit. */
    zoneIds: z.array(z.string().max(80)).max(100).default([]),
    payPlanId: z.string().max(80).optional(),
    maxActiveJobs: z.number().int().min(1).max(50).optional(),
    cashLimit: z.number().min(0).optional(),
    note: z.string().trim().max(2000).optional(),
  }),
  z.object({
    type: z.literal("changes_needed"),
    fields: z.array(Note).max(100).default([]),
    documents: z.array(Note).max(50).default([]),
    note: z.string().trim().max(2000).optional(),
  }),
  z.object({ type: z.literal("reject"), reason: z.string().trim().min(3).max(2000) }),
]);

/**
 * POST /api/admin/rider-applications/[id]/decision — approve (the applicant
 * becomes a rider with the Rider role, on the branches, zones, pay plan and
 * limits chosen here), send it back with the fields and documents to fix, or
 * reject it with a reason (module spec §3). The reviewer must have taken it;
 * a decision on an application already decided is refused (`ALREADY_DECIDED`).
 */
export const POST = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:rider-applications:decision" }, demo: "block-mutations" },
  async ({ request, params, session }) => {
    const decision = await validateBody(request, Body);
    const decided = await decideApplication({
      applicationId: params.id,
      reviewerId: session.user.id,
      decision,
      audit: createAuditContext(request, session),
    });
    return successResponse(
      { id: String(decided.application._id), status: decided.application.status, ...(decided.riderId ? { riderId: decided.riderId } : {}) },
      decision.type === "approve" ? "Application approved" : decision.type === "reject" ? "Application rejected" : "Sent back for changes",
    );
  },
);
