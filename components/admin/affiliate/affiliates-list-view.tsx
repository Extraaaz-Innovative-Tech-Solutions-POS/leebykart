import { Suspense } from "react";
import {
  AdminStatsStripSkeleton,
} from "@/components/admin/admin-stats-strip";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { AffiliatesStatsStrip } from "@/components/admin/affiliate/affiliates-stats-strip";
import { AffiliatesDataTable } from "@/components/admin/affiliate/affiliates-data-table";
import { fetchAdminAffiliateList } from "@/lib/affiliate/affiliate-admin-list";
import { getStoreCurrency } from "@/lib/intl/server-currency";

type SearchParams = { [key: string]: string | string[] | undefined };

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

function parseQuery(searchParams: SearchParams) {
  const read = (key: string) =>
    typeof searchParams[key] === "string" ? (searchParams[key] as string) : undefined;
  const page = Number.parseInt(read("page") ?? "", 10);
  const limit = Number.parseInt(read("limit") ?? "", 10);
  return {
    page: Number.isFinite(page) && page > 0 ? page : 1,
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE,
    search: read("search"),
    status: read("status") ?? "all",
  };
}

/**
 * The Affiliates tab: like `OrdersListView`, the stats strip and the table
 * stream in independently, each in its own Suspense boundary. The query
 * string is the table's whole state — every search, filter and page change
 * is a navigation that re-runs `fetchAdminAffiliateList` here.
 */
export function AffiliatesListView({
  locale,
  canManage,
  searchParams,
}: {
  locale: string;
  canManage: boolean;
  searchParams: SearchParams;
}) {
  const query = parseQuery(searchParams);

  return (
    <div className="space-y-4">
      <Suspense fallback={<AdminStatsStripSkeleton items={5} />}>
        <AffiliatesStatsStrip locale={locale} />
      </Suspense>

      <Suspense
        fallback={
          <AdminListSkeleton
            stats={0}
            columns={9}
            tabs={0}
            selectable={false}
            rowActions
            headerActions={0}
          />
        }
      >
        <AffiliatesTable locale={locale} canManage={canManage} query={query} />
      </Suspense>
    </div>
  );
}

async function AffiliatesTable({
  locale,
  canManage,
  query,
}: {
  locale: string;
  canManage: boolean;
  query: ReturnType<typeof parseQuery>;
}) {
  const [list, currency] = await Promise.all([
    fetchAdminAffiliateList(query),
    getStoreCurrency(),
  ]);

  return (
    <AffiliatesDataTable
      locale={locale}
      currency={currency.code}
      canManage={canManage}
      data={JSON.parse(JSON.stringify(list.items))}
      pagination={{
        page: list.page,
        limit: list.limit,
        total: list.total,
        totalPages: list.totalPages,
      }}
    />
  );
}
