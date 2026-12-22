"use client";

import { Truck } from "lucide-react";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { CurrencyCell, DataTable, TextCell, type DataTableColumn, type DataTableTab } from "@/components/ui/data-table";
import { useApiList } from "@/hooks/use-api-list";
import type { RiderJobCounts, RiderJobRow } from "@/lib/delivery/rider-job-list";
import { JobStatusBadge, OrderCell } from "./delivery-cells";

const TABS: Array<{ id: keyof RiderJobCounts; label: string }> = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "delivered", label: "Delivered" },
  { id: "returned", label: "Returned" },
  { id: "cancelled", label: "Cancelled" },
];

/**
 * A rider's Jobs tab (/admin/riders/[id]): the jobs given to them, newest
 * first, as the dispatch board words them, a page at a time from GET
 * /api/admin/riders/[id]/jobs. The board is where they are assigned and taken
 * back; its button opens the board on this rider's jobs.
 */
export function RiderJobsTab({ riderId }: { riderId: string }) {
  const list = useApiList<RiderJobRow, { counts?: RiderJobCounts }>({
    url: `/api/admin/riders/${riderId}/jobs`,
    errorMessage: "The jobs could not be loaded.",
  });
  const counts = list.meta?.counts;

  const header = buildAdminCommerceTableHeader({
    title: "Jobs",
    secondaryActions: [
      {
        id: "board",
        label: "Dispatch board",
        icon: <Truck className="h-4 w-4" />,
        href: `/admin/dispatch?view=active&riderId=${riderId}`,
      },
    ],
  });

  const tabs: DataTableTab[] = TABS.map((tab) => ({ ...tab, count: counts?.[tab.id] }));

  const columns: DataTableColumn<RiderJobRow>[] = [
    {
      id: "order",
      header: "Order",
      cell: (job) => <OrderCell orderId={job.orderId} orderNumber={job.orderNumber} at={job.createdAt} />,
    },
    {
      id: "branch",
      header: "Branch",
      cell: (job) => (
        <div className="min-w-0">
          <TextCell value={job.branchName} truncate maxWidth="160px" />
          {typeof job.distanceKm === "number" ? (
            <div className="text-xs tabular-nums text-muted-foreground">{job.distanceKm} km to the door</div>
          ) : null}
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (job) => (
        <div className="min-w-0 max-w-64 whitespace-normal">
          <JobStatusBadge status={job.status} />
          {job.attempts > 0 ? (
            <div className="mt-1 text-xs tabular-nums text-muted-foreground">
              Attempt {job.attempts} of {job.attemptLimit}
            </div>
          ) : null}
          {job.orderCancelled ? (
            <div className="mt-1 text-xs font-medium text-red-700 dark:text-red-300">
              Order cancelled: the rider is to bring the parcel back
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: "cash",
      header: "Cash to collect",
      cell: (job) =>
        job.amountDue > 0 ? <CurrencyCell value={job.amountDue} /> : <span className="text-muted-foreground">Prepaid</span>,
      className: "text-right tabular-nums",
    },
  ];

  return (
    <DataTable
      data={list.items}
      columns={columns}
      keyField="_id"
      isLoading={list.isLoading}
      loadingMode="rows"
      title={header.title}
      actions={header.actions}
      tabs={tabs}
      activeTab={list.activeTab}
      onTabChange={list.handleTabChange}
      searchable
      searchPlaceholder="Search by order number"
      searchValue={list.search}
      onSearchChange={list.handleSearchChange}
      toolbarActions={header.toolbarActions}
      toolbarLayout={header.toolbarLayout}
      tabsVariant={header.tabsVariant}
      filtersVariant={header.filtersVariant}
      appearance={header.appearance}
      stackedTopControls={header.stackedTopControls}
      showToolbarSortButton={header.showToolbarSortButton}
      sortColumn={list.sortBy}
      sortDirection={list.sortOrder}
      onSortChange={list.handleSortChange}
      // No "Showing 0 of 0" before the first page has arrived.
      pagination={list.meta ? list.pagination : undefined}
      onPageChange={list.handlePageChange}
      onPageSizeChange={list.handlePageSizeChange}
      emptyMessage={list.activeTab === "all" ? "No jobs yet." : "No jobs here."}
      emptyDescription="Jobs reach a rider from the dispatch board, by hand or by matching."
      emptyIcon={<Truck className="h-8 w-8" />}
    />
  );
}
