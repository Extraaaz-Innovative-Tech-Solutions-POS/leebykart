import "server-only";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { isValidObjectId } from "@/lib/api/validate";
import { NotFoundError } from "@/lib/api/errors";
import { fetchAdminAffiliateDetail } from "@/lib/affiliate/affiliate-admin-detail";

/** GET /api/admin/affiliates/[id] — one affiliate's profile, application, codes and numbers slot. */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:affiliates:read", preset: "lenient" } },
  async ({ params }) => {
    if (!isValidObjectId(params.id)) throw new NotFoundError("Affiliate");
    const affiliate = await fetchAdminAffiliateDetail(params.id);
    if (!affiliate) throw new NotFoundError("Affiliate");
    return successResponse(affiliate);
  },
);
