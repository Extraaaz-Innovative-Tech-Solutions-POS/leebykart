import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { paginatedResponse, successResponse } from "@/lib/api/response";
import { validateBody, validateQuery } from "@/lib/api/validate";
import { audit, createAuditContext } from "@/lib/audit";
import { inviteView, usersById } from "@/lib/delivery/application-admin-view";
import { createInvite } from "@/lib/delivery/invites";
import { fetchRiderInviteList } from "@/lib/delivery/rider-application-list";
import { AdminListQuerySchema } from "@/lib/validations/list-query";

const Body = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().max(320),
  phone: z.string().trim().max(50).optional(),
  /** Suggestions the reviewer sees; they decide at approval. */
  branchId: z.string().trim().max(40).optional(),
  payPlanId: z.string().trim().max(80).optional(),
  /** The language to write to them in. */
  locale: z.string().trim().max(12).optional(),
});

/**
 * GET /api/admin/rider-invites?search=&page=&limit= — the invitations sent,
 * newest first (module spec §3, §19; lib/delivery/rider-application-list.ts).
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:rider-invites:list" } },
  async ({ request }) => {
    const query = validateQuery(request, AdminListQuerySchema);
    const list = await fetchRiderInviteList(query);
    return paginatedResponse(list.items, list.page, list.limit, list.total);
  },
);

/**
 * POST /api/admin/rider-invites — invite someone to apply: a one-time link by
 * email and text with their details filled in (module spec §3). They are
 * reviewed like everyone else. When neither channel could carry the link, it
 * comes back once in `link` for the manager to pass on.
 */
export const POST = withApi(
  { auth: "admin", rateLimit: { action: "admin:rider-invites:create" }, demo: "block-mutations" },
  async ({ request, session }) => {
    const body = await validateBody(request, Body);
    const created = await createInvite({ ...body, invitedBy: session.user.id });
    await audit(createAuditContext(request, session), {
      action: "INVITE_SENT",
      resource: "riderInvite",
      resourceId: String(created.invite._id),
      resourceName: created.invite.email,
      changes: { after: { name: created.invite.name, sentVia: created.sentVia }, summary: `Invited ${created.invite.email} to apply as a rider` },
    });
    const users = await usersById([created.invite.createdBy]);
    return successResponse(
      { ...inviteView(created.invite, users, new Date()), ...(created.link ? { link: created.link } : {}) },
      created.sentVia.length ? "Invitation sent" : "Invitation created",
      201,
    );
  },
);
