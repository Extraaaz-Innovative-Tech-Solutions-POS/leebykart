import { Suspense } from "react";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { AffiliateCommissionsTable } from "@/components/admin/affiliate/affiliate-commissions-table";
import { fetchAdminAffiliateCommissionList } from "@/lib/affiliate/affiliate-commission-admin-list";
import { fetchAffiliateFilterOptions } from "@/lib/affiliate/affiliate-admin-list";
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
    status: read("status") ?? "all",
    affiliateId: read("affiliate"),
    date: read("date"),
  };
}

export function CommissionsListView({
  locale,
  searchParams,
}: {
  locale: string;
  searchParams: SearchParams;
}) {
  const query = parseQuery(searchParams);

  return (
    <Suspense
      fallback={
        <AdminListSkeleton stats={0} columns={7} tabs={0} selectable={false} headerActions={0} />
      }
    >
      <CommissionsTable locale={locale} query={query} />
    </Suspense>
  );
}

async function CommissionsTable({
  locale,
  query,
}: {
  locale: string;
  query: ReturnType<typeof parseQuery>;
}) {
  const [list, currency, affiliateOptions] = await Promise.all([
    fetchAdminAffiliateCommissionList(query),
    getStoreCurrency(),
    fetchAffiliateFilterOptions(),
  ]);

  return (
    <AffiliateCommissionsTable
      locale={locale}
      area="admin"
      currency={currency.code}
      data={JSON.parse(JSON.stringify(list.items))}
      pagination={{ page: list.page, limit: list.limit, total: list.total, totalPages: list.totalPages }}
      engineAvailable={list.engineAvailable}
      affiliateOptions={affiliateOptions}
    />
  );
}
