import { Suspense } from "react";
import { AdminStatsStripSkeleton } from "@/components/admin/admin-stats-strip";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { ReferralsStatsStrip } from "@/components/admin/affiliate/referrals-stats-strip";
import { ReferralsDataTable } from "@/components/admin/affiliate/referrals-data-table";
import { fetchAdminReferralList } from "@/lib/affiliate/referrals-admin-list";

type SearchParams = { [key: string]: string | string[] | undefined };

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

function parseQuery(searchParams: SearchParams) {
  const read = (key: string) => (typeof searchParams[key] === "string" ? (searchParams[key] as string) : undefined);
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
 * The Referrals tab: like `AffiliatesListView`, the stats strip and the
 * table stream in independently, each in its own Suspense boundary.
 */
export function ReferralsListView({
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
      <Suspense fallback={<AdminStatsStripSkeleton items={4} />}>
        <ReferralsStatsStrip locale={locale} />
      </Suspense>

      <Suspense
        fallback={
          <AdminListSkeleton
            stats={0}
            columns={7}
            tabs={0}
            selectable={false}
            rowActions
            headerActions={0}
          />
        }
      >
        <ReferralsTable locale={locale} canManage={canManage} query={query} />
      </Suspense>
    </div>
  );
}

async function ReferralsTable({
  locale,
  canManage,
  query,
}: {
  locale: string;
  canManage: boolean;
  query: ReturnType<typeof parseQuery>;
}) {
  const list = await fetchAdminReferralList(query);

  return (
    <ReferralsDataTable
      locale={locale}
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
