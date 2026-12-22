import { Suspense } from "react";
import { AdminStatsStripSkeleton } from "@/components/admin/admin-stats-strip";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { AffiliatePayoutsStatsStrip } from "@/components/admin/affiliate/affiliate-payouts-stats-strip";
import { AffiliatePayoutsDataTable } from "@/components/admin/affiliate/affiliate-payouts-data-table";
import { fetchAdminAffiliatePayoutList } from "@/lib/affiliate/affiliate-payouts-admin-list";
import { resolveAffiliatePayoutsCanManage } from "@/lib/affiliate/affiliate-admin-access";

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
 * The Payouts tab: like `AffiliatesListView`, the stats strip and the table
 * stream in independently, each in its own Suspense boundary. Replaces the
 * old `AffiliatePayoutsTab` (a plain client-fetched `<Table>` with a raw
 * affiliate ObjectId in the Affiliate column and a hand-rolled status button
 * row instead of the shared `DataTable`'s tabs).
 */
export function AffiliatePayoutsListView({
  locale,
  searchParams,
}: {
  locale: string;
  searchParams: SearchParams;
}) {
  const query = parseQuery(searchParams);

  return (
    <div className="space-y-4">
      <Suspense fallback={<AdminStatsStripSkeleton items={4} />}>
        <AffiliatePayoutsStatsStrip locale={locale} />
      </Suspense>

      <Suspense
        fallback={
          <AdminListSkeleton
            stats={0}
            columns={6}
            tabs={7}
            selectable={false}
            rowActions
            headerActions={0}
            toolbarAction
          />
        }
      >
        <PayoutsTable locale={locale} query={query} />
      </Suspense>
    </div>
  );
}

async function PayoutsTable({
  locale,
  query,
}: {
  locale: string;
  query: ReturnType<typeof parseQuery>;
}) {
  const canManagePayouts = await resolveAffiliatePayoutsCanManage();
  const list = await fetchAdminAffiliatePayoutList(query, { canManagePayouts });

  return (
    <AffiliatePayoutsDataTable
      locale={locale}
      canManagePayouts={canManagePayouts}
      data={JSON.parse(JSON.stringify(list.items))}
      pagination={{ page: list.page, limit: list.limit, total: list.total, totalPages: list.totalPages }}
    />
  );
}
