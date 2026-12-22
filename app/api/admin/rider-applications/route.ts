import { withApi } from "@/lib/api/handler";
import { paginatedResponse } from "@/lib/api/response";
import { validateQuery } from "@/lib/api/validate";
import { fetchRiderApplicationList } from "@/lib/delivery/rider-application-list";
import { RiderApplicationListQuerySchema } from "@/lib/validations/list-query";

/**
 * GET /api/admin/rider-applications?status=&source=&search=&page=&limit= — the
 * application queue (module spec §3, §19), listed by status and by where the
 * application came from (lib/delivery/rider-application-list.ts). Left out,
 * `status` is the work queue, oldest submitted first; "any" is every
 * application. The invitations are GET /api/admin/rider-invites.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:rider-applications:list" } },
  async ({ request }) => {
    const query = validateQuery(request, RiderApplicationListQuerySchema);
    const list = await fetchRiderApplicationList(query);
    return paginatedResponse(list.items, list.page, list.limit, list.total);
  },
);
