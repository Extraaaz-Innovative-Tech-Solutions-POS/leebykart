"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Eye } from "lucide-react";
import { useListNavigation } from "@/hooks/use-list-navigation";
import {
  DataTable,
  type DataTableAction,
  type DataTableColumn,
  type DataTableFilter,
} from "@/components/ui/data-table";
import { TextCell } from "@/components/ui/data-table/cell-renderers";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { ApplicationReviewDialog } from "@/components/admin/affiliate/application-review-dialog";
import type { AdminAffiliateApplicationItem } from "@/lib/affiliate/affiliate-admin-list";

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  rejected: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
};

interface ApplicationsDataTableProps {
  locale: string;
  data: AdminAffiliateApplicationItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  canManage: boolean;
}

export function ApplicationsDataTable({
  locale,
  data,
  pagination,
  canManage,
}: ApplicationsDataTableProps) {
  const t = useTranslations();
  const [reviewing, setReviewing] = useState<AdminAffiliateApplicationItem | null>(null);

  const list = useListNavigation<AdminAffiliateApplicationItem>({
    items: data,
    pagination: {
      page: pagination.page,
      limit: pagination.limit,
      total: pagination.total,
      totalPages: pagination.totalPages,
    },
    tabParam: "status",
    filterIds: ["status"],
    defaultSortBy: "createdAt",
  });

  const columns = useMemo<DataTableColumn<AdminAffiliateApplicationItem>[]>(
    () => [
      {
        id: "applicant",
        header: t("admin.affiliatesPage.table.affiliate"),
        cell: (row) => (
          <div className="min-w-0">
            <TextCell
              value={row.name || row.email}
              truncate
              maxWidth="220px"
              className="font-medium text-slate-700 dark:text-slate-300"
            />
            {row.name ? (
              <p className="truncate text-xs text-muted-foreground" style={{ maxWidth: "220px" }}>
                {row.email}
              </p>
            ) : null}
          </div>
        ),
        className: "w-[240px]",
      },
      {
        id: "channels",
        header: t("admin.affiliatesPage.applicationDialog.channels"),
        cell: (row) => (
          <TextCell
            value={row.application.channels
              .map((channel) => t(`affiliate.account.apply.channelTypes.${channel.type}`))
              .join(", ")}
            truncate
            maxWidth="200px"
          />
        ),
        className: "w-[200px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
      {
        id: "country",
        header: t("admin.affiliatesPage.applicationDialog.country"),
        cell: (row) => <span>{row.application.country ?? "—"}</span>,
        className: "w-[100px] hidden lg:table-cell",
        headerClassName: "hidden lg:table-cell",
      },
      {
        id: "status",
        header: t("admin.affiliatesPage.table.status"),
        cell: (row) => (
          <span
            className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[12px] font-medium ${STATUS_STYLES[row.status] ?? STATUS_STYLES.pending}`}
          >
            {t(`admin.affiliatesPage.status.${row.status}`)}
          </span>
        ),
        className: "w-[120px]",
      },
      {
        id: "submitted",
        header: t("admin.affiliatesPage.table.joined"),
        cell: (row) => (
          <span className="text-xs text-muted-foreground">
            {new Date(row.createdAt).toLocaleDateString(locale)}
          </span>
        ),
        className: "w-[110px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
    ],
    [t, locale],
  );

  const filters: DataTableFilter[] = [
    {
      id: "status",
      label: t("admin.affiliatesPage.table.status"),
      type: "select",
      options: [
        { label: t("common.all"), value: "all" },
        { label: t("admin.affiliatesPage.status.pending"), value: "pending" },
        { label: t("admin.affiliatesPage.status.rejected"), value: "rejected" },
      ],
    },
  ];

  const rowActions = useCallback(
    (row: AdminAffiliateApplicationItem): DataTableAction[] => [
      {
        id: "review",
        label: t("admin.affiliatesPage.applicationDialog.review"),
        icon: <Eye className="h-4 w-4" />,
        onClick: () => setReviewing(row),
      },
    ],
    [t],
  );

  return (
    <>
      <DataTable<AdminAffiliateApplicationItem>
        {...buildAdminCommerceTableHeader({ title: t("admin.affiliatesPage.applicationsTable.title") })}
        data={list.items}
        columns={columns}
        keyField="_id"
        isLoading={list.isLoading}
        loadingMode="rows"
        filters={filters}
        filterValues={list.filters}
        onFilterChange={list.handleFilterChange}
        pagination={{
          page: list.pagination.page,
          pageSize: list.pagination.pageSize,
          total: list.pagination.total,
          totalPages: list.pagination.totalPages,
        }}
        onPageChange={list.handlePageChange}
        onPageSizeChange={list.handlePageSizeChange}
        sortColumn={list.sortBy}
        sortDirection={list.sortOrder}
        onSortChange={list.handleSortChange}
        onRowClick={canManage ? (row) => setReviewing(row) : undefined}
        rowActions={rowActions}
        rowActionsVariant="dropdown"
        emptyMessage={t("admin.affiliatesPage.applicationsTable.empty")}
        className="overflow-hidden [&_thead_th]:text-xs [&_tbody_td]:text-xs"
      />
      <ApplicationReviewDialog
        application={reviewing}
        onOpenChange={(open) => !open && setReviewing(null)}
        onDecided={() => list.refetch()}
      />
    </>
  );
}
