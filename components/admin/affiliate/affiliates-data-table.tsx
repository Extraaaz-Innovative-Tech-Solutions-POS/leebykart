"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Ban, Eye, Pencil, RotateCcw, ShieldOff } from "lucide-react";
import { useListNavigation } from "@/hooks/use-list-navigation";
import {
  DataTable,
  type DataTableAction,
  type DataTableColumn,
  type DataTableFilter,
} from "@/components/ui/data-table";
import { TextCell } from "@/components/ui/data-table/cell-renderers";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { CustomRateDialog } from "@/components/admin/affiliate/custom-rate-dialog";
import { AffiliateDecisionDialog, type AffiliateDecision } from "@/components/admin/affiliate/affiliate-decision-dialog";
import { formatCurrency } from "@/lib/intl/money";
import type { AdminAffiliateListItem } from "@/lib/affiliate/affiliate-admin-list";

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  approved: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-300",
  rejected: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
  suspended: "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300",
  banned: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

function StatusBadge({ status, label }: { status: string; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[12px] font-medium ${STATUS_STYLES[status] ?? STATUS_STYLES.pending}`}
    >
      {label}
    </span>
  );
}

interface AffiliatesDataTableProps {
  locale: string;
  currency: string;
  data: AdminAffiliateListItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  canManage: boolean;
}

export function AffiliatesDataTable({
  locale,
  currency,
  data,
  pagination,
  canManage,
}: AffiliatesDataTableProps) {
  const t = useTranslations();
  const [rateDialog, setRateDialog] = useState<AdminAffiliateListItem | null>(null);
  const [decisionDialog, setDecisionDialog] = useState<{
    affiliate: AdminAffiliateListItem;
    decision: AffiliateDecision;
  } | null>(null);

  const list = useListNavigation<AdminAffiliateListItem>({
    items: data,
    pagination: {
      page: pagination.page,
      limit: pagination.limit,
      total: pagination.total,
      totalPages: pagination.totalPages,
    },
    tabParam: "status",
    filterIds: ["status"],
    defaultSortBy: "joinedAt",
  });

  const money = useCallback(
    (amount: number) => formatCurrency(amount, currency, locale),
    [currency, locale],
  );

  const basePath = `/${locale}/admin/affiliates`;

  const columns = useMemo<DataTableColumn<AdminAffiliateListItem>[]>(
    () => [
      {
        id: "affiliate",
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
        id: "code",
        header: t("admin.affiliatesPage.table.code"),
        cell: (row) => (
          <span className="font-mono text-xs">{row.code ?? "—"}</span>
        ),
        className: "w-[130px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
      {
        id: "status",
        header: t("admin.affiliatesPage.table.status"),
        cell: (row) => (
          <StatusBadge
            status={row.status}
            label={t(`admin.affiliatesPage.status.${row.status}`)}
          />
        ),
        className: "w-[130px]",
      },
      {
        id: "clicks",
        header: t("admin.affiliatesPage.table.clicks30d"),
        cell: (row) => <span>{row.clicks30d.toLocaleString(locale)}</span>,
        className: "w-[100px] text-center hidden lg:table-cell",
        headerClassName: "hidden lg:table-cell text-center",
      },
      {
        id: "orders",
        header: t("admin.affiliatesPage.table.orders"),
        cell: (row) => <span>{row.orders.toLocaleString(locale)}</span>,
        className: "w-[90px] text-center hidden lg:table-cell",
        headerClassName: "hidden lg:table-cell text-center",
      },
      {
        id: "pending",
        header: t("admin.affiliatesPage.table.pending"),
        cell: (row) => <span>{money(row.pending)}</span>,
        className: "w-[120px] text-right hidden xl:table-cell",
        headerClassName: "hidden xl:table-cell text-right",
      },
      {
        id: "approved",
        header: t("admin.affiliatesPage.table.approved"),
        cell: (row) => <span>{money(row.approved)}</span>,
        className: "w-[120px] text-right hidden xl:table-cell",
        headerClassName: "hidden xl:table-cell text-right",
      },
      {
        id: "paid",
        header: t("admin.affiliatesPage.table.paid"),
        cell: (row) => <span>{money(row.paid)}</span>,
        className: "w-[120px] text-right",
        headerClassName: "text-right",
      },
      {
        id: "joined",
        header: t("admin.affiliatesPage.table.joined"),
        cell: (row) => (
          <span className="text-xs text-muted-foreground">
            {new Date(row.joinedAt).toLocaleDateString(locale)}
          </span>
        ),
        className: "w-[110px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
    ],
    [t, locale, money],
  );

  const filters: DataTableFilter[] = [
    {
      id: "status",
      label: t("admin.affiliatesPage.table.status"),
      type: "select",
      options: [
        { label: t("common.all"), value: "all" },
        { label: t("admin.affiliatesPage.status.pending"), value: "pending" },
        { label: t("admin.affiliatesPage.status.approved"), value: "approved" },
        { label: t("admin.affiliatesPage.status.rejected"), value: "rejected" },
        { label: t("admin.affiliatesPage.status.suspended"), value: "suspended" },
        { label: t("admin.affiliatesPage.status.banned"), value: "banned" },
      ],
    },
  ];

  const rowActions = useCallback(
    (row: AdminAffiliateListItem): DataTableAction[] => {
      const viewAction: DataTableAction = {
        id: "view",
        label: t("common.viewDetails"),
        icon: <Eye className="h-4 w-4" />,
        href: `${basePath}/${row._id}`,
      };
      if (!canManage) return [viewAction];

      const actions: DataTableAction[] = [viewAction];
      if (row.status === "approved") {
        actions.push({
          id: "suspend",
          label: t("admin.affiliatesPage.actions.suspend"),
          icon: <ShieldOff className="h-4 w-4" />,
          onClick: () => setDecisionDialog({ affiliate: row, decision: "suspend" }),
        });
      } else if (row.status === "suspended" || row.status === "banned") {
        actions.push({
          id: "reinstate",
          label: t("admin.affiliatesPage.actions.reinstate"),
          icon: <RotateCcw className="h-4 w-4" />,
          onClick: () => setDecisionDialog({ affiliate: row, decision: "reinstate" }),
        });
      }
      if (row.status !== "banned") {
        actions.push({
          id: "ban",
          label: t("admin.affiliatesPage.actions.ban"),
          icon: <Ban className="h-4 w-4" />,
          variant: "destructive",
          onClick: () => setDecisionDialog({ affiliate: row, decision: "ban" }),
        });
      }
      actions.push({
        id: "customRate",
        label: t("admin.affiliatesPage.actions.customRate"),
        icon: <Pencil className="h-4 w-4" />,
        onClick: () => setRateDialog(row),
      });
      return actions;
    },
    [basePath, canManage, t],
  );

  return (
    <>
      <DataTable<AdminAffiliateListItem>
        {...buildAdminCommerceTableHeader({ title: t("admin.affiliatesPage.table.title") })}
        data={list.items}
        columns={columns}
        keyField="_id"
        isLoading={list.isLoading}
        loadingMode="rows"
        searchable
        searchPlaceholder={t("admin.affiliatesPage.table.searchPlaceholder")}
        searchValue={list.search}
        onSearchChange={list.handleSearchChange}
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
        rowActions={rowActions}
        rowActionsVariant="dropdown"
        emptyMessage={t("admin.affiliatesPage.table.empty")}
        className="overflow-hidden [&_thead_th]:text-xs [&_tbody_td]:text-xs"
      />
      <CustomRateDialog
        affiliate={rateDialog}
        onOpenChange={(open) => !open && setRateDialog(null)}
        onSaved={() => list.refetch()}
      />
      <AffiliateDecisionDialog
        affiliate={decisionDialog?.affiliate ?? null}
        decision={decisionDialog?.decision ?? null}
        onOpenChange={(open) => !open && setDecisionDialog(null)}
        onDecided={() => list.refetch()}
      />
    </>
  );
}
