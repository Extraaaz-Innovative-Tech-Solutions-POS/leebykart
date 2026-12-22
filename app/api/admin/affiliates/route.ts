import "server-only";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { validateQuery } from "@/lib/api/validate";
import { paginatedResponse } from "@/lib/api/response";
import { AFFILIATE_STATUS } from "@/models";
import { fetchAdminAffiliateList } from "@/lib/affiliate/affiliate-admin-list";

const AFFILIATE_LIST_STATUSES = [...Object.values(AFFILIATE_STATUS), "all"] as const;

const AdminAffiliateListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(AFFILIATE_LIST_STATUSES).default("all"),
  search: z.string().trim().max(200).optional(),
});

/** GET /api/admin/affiliates — paged, filterable by status, searchable by name/email. */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:affiliates:list", preset: "lenient" } },
  async ({ request }) => {
    const { page, limit, status, search } = validateQuery(
      request,
      AdminAffiliateListQuerySchema,
    );
    const list = await fetchAdminAffiliateList({ page, limit, status, search });
    return paginatedResponse(list.items, list.page, list.limit, list.total);
  },
);
