import { Suspense } from "react";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { ApplicationsDataTable } from "@/components/admin/affiliate/applications-data-table";
import { fetchAdminAffiliateApplications } from "@/lib/affiliate/affiliate-admin-list";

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

export function ApplicationsListView({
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
    <Suspense
      fallback={
        <AdminListSkeleton stats={0} columns={5} tabs={0} selectable={false} rowActions headerActions={0} />
      }
    >
      <ApplicationsTable locale={locale} canManage={canManage} query={query} />
    </Suspense>
  );
}

async function ApplicationsTable({
  locale,
  canManage,
  query,
}: {
  locale: string;
  canManage: boolean;
  query: ReturnType<typeof parseQuery>;
}) {
  const list = await fetchAdminAffiliateApplications(query);

  return (
    <ApplicationsDataTable
      locale={locale}
      canManage={canManage}
      data={JSON.parse(JSON.stringify(list.items))}
      pagination={{ page: list.page, limit: list.limit, total: list.total, totalPages: list.totalPages }}
    />
  );
}
