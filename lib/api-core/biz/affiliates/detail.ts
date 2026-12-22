import { AffiliateDetail } from "@/contracts/mobile/biz/v1/affiliates";
import { BIZ_ACCESS, grantCan } from "@/lib/api-core/biz/access";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineBizRoute } from "@/lib/api-core/registry";
import { fetchAdminAffiliateDetail } from "@/lib/affiliate/affiliate-admin-detail";
import { connectDB } from "@/lib/db";
import type { BizWorkspaceGrant } from "@/lib/api-core/biz/actor";
import { requireAffiliateProgram, storeCurrency, toAffiliateDetail } from "./read";

const OBJECT_ID = /^[a-f\d]{24}$/i;

/** One affiliate, with the decisions this operator may take on them now; 404 for an id that is none. */
export async function readAffiliate(id: string, workspace: BizWorkspaceGrant): Promise<AffiliateDetail> {
  const detail = OBJECT_ID.test(id) ? await fetchAdminAffiliateDetail(id) : null;
  if (!detail) throw new MobileApiError(404, "NOT_FOUND", "Affiliate not found.");
  return toAffiliateDetail(detail, await storeCurrency(), grantCan(workspace, "REVIEW_AFFILIATES"));
}

/** GET /affiliates/{id}: the website's admin detail of one affiliate (`fetchAdminAffiliateDetail`). */
export const affiliateDetailRoute = defineBizRoute({
  id: "affiliates.detail",
  method: "GET",
  path: "/affiliates/{id}",
  auth: "user",
  ...BIZ_ACCESS.VIEW_AFFILIATES,
  cache: { kind: "private" },
  etag: true,
  rateLimit: { bucket: "biz:affiliates:read", preset: "lenient" },
  output: AffiliateDetail,
  handler: async ({ params, workspace }) => {
    await connectDB();
    await requireAffiliateProgram();
    return readAffiliate(params.id, workspace);
  },
});
