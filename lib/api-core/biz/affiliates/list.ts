import { LIST_DEFAULT_LIMIT } from "@/contracts/mobile/biz/v1/common";
import { AffiliateList, AffiliateListQuery } from "@/contracts/mobile/biz/v1/affiliates";
import { BIZ_ACCESS } from "@/lib/api-core/biz/access";
import { defineBizRoute } from "@/lib/api-core/registry";
import { nextPageCursor, pageFromCursor } from "@/lib/api-core/shop/page-cursor";
import { fetchAdminAffiliateList } from "@/lib/affiliate/affiliate-admin-list";
import { connectDB } from "@/lib/db";
import { requireAffiliateProgram, storeCurrency, toAffiliateListItem } from "./read";

/**
 * GET /affiliates: the website's Affiliates table (`fetchAdminAffiliateList`),
 * newest first, paged by position as the website pages it.
 */
export const affiliateListRoute = defineBizRoute({
  id: "affiliates.list",
  method: "GET",
  path: "/affiliates",
  auth: "user",
  ...BIZ_ACCESS.VIEW_AFFILIATES,
  cache: { kind: "private" },
  etag: true,
  rateLimit: { bucket: "biz:affiliates:read", preset: "lenient" },
  input: AffiliateListQuery,
  output: AffiliateList,
  handler: async ({ input }) => {
    await connectDB();
    await requireAffiliateProgram();
    const page = pageFromCursor(input.cursor);
    const limit = input.limit ?? LIST_DEFAULT_LIMIT;
    const [list, currency] = await Promise.all([
      fetchAdminAffiliateList({ page, limit, status: input.status ?? "all", search: input.search }),
      storeCurrency(),
    ]);
    return {
      items: list.items.map((item) => toAffiliateListItem(item, currency)),
      nextCursor: nextPageCursor(page, list.totalPages),
    };
  },
});
