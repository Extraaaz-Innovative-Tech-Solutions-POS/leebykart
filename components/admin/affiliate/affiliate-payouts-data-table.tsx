"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Banknote, Download, CalendarDays } from "lucide-react";
import { useListNavigation } from "@/hooks/use-list-navigation";
import {
  DataTable,
  type DataTableAction,
  type DataTableColumn,
  type DataTableTab,
} from "@/components/ui/data-table";
import { TextCell } from "@/components/ui/data-table/cell-renderers";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { formatCurrency } from "@/lib/intl/money";
import { resolveCurrency } from "@/lib/intl/currencies";
import {
  RecordAffiliatePayoutDialog,
  type AffiliatePayoutRow,
} from "@/components/admin/affiliates/record-affiliate-payout-dialog";
import type { AdminAffiliatePayoutListItem } from "@/lib/affiliate/affiliate-payouts-admin-list";
import { CHECKOUT_GATEWAY_LABELS, type CheckoutGatewayId } from "@/lib/payments/checkout-gateway-ids";

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
  processing: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  paid: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-300",
  failed: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
  cancelled: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
  returned: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

function StatusBadge({ status, label }: { status: string; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[12px] font-medium ${STATUS_STYLES[status] ?? STATUS_STYLES.draft}`}
    >
      {label}
    </span>
  );
}

const RECORDABLE_STATUSES = new Set(["draft", "processing", "paid"]);

interface AffiliatePayoutsDataTableProps {
  canManagePayouts: boolean;
  locale: string;
  data: AdminAffiliatePayoutListItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

/**
 * The admin Payouts table — the shared `DataTable` (affiliate name/email,
 * ⋮ "Record payout" instead of the old plain button, native status tabs
 * instead of a hand-rolled button row), same shape as the Affiliates and
 * Commissions tables in this section.
 */
export function AffiliatePayoutsDataTable({
  canManagePayouts,
  locale,
  data,
  pagination,
}: AffiliatePayoutsDataTableProps) {
  const t = useTranslations();
  const [selected, setSelected] = useState<AffiliatePayoutRow | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const list = useListNavigation<AdminAffiliatePayoutListItem>({
    items: data,
    pagination: {
      page: pagination.page,
      limit: pagination.limit,
      total: pagination.total,
      totalPages: pagination.totalPages,
    },
    tabParam: "status",
    defaultSortBy: "createdAt",
  });

  const money = useCallback(
    (amount: number, currencyCode: string) => {
      const currency = resolveCurrency(String(currencyCode || "").toUpperCase() || "USD");
      return formatCurrency(Number(amount || 0), currency.code, currency.locale);
    },
    [],
  );

  const date = useCallback(
    (value?: string) =>
      value
        ? new Date(value).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })
        : "—",
    [locale],
  );

  const statusLabel = useMemo(
    () => ({
      draft: t("affiliate.payouts.status.draft"),
      processing: t("affiliate.payouts.status.processing"),
      paid: t("affiliate.payouts.status.paid"),
      failed: t("affiliate.payouts.status.failed"),
      cancelled: t("affiliate.payouts.status.cancelled"),
      returned: t("affiliate.payouts.status.returned"),
    }),
    [t],
  );

  const columns = useMemo<DataTableColumn<AdminAffiliatePayoutListItem>[]>(
    () => [
      {
        id: "affiliate",
        header: t("affiliate.payouts.admin.affiliate"),
        cell: (row) => (
          <div className="min-w-0">
            <TextCell
              value={row.affiliateName || row.affiliateEmail || "—"}
              truncate
              maxWidth="200px"
              className="font-medium text-slate-700 dark:text-slate-300"
            />
            {row.affiliateName && row.affiliateEmail ? (
              <p className="truncate text-xs text-muted-foreground" style={{ maxWidth: "200px" }}>
                {row.affiliateEmail}
              </p>
            ) : null}
          </div>
        ),
        className: "w-[220px]",
      },
      {
        id: "method",
        header: t("affiliate.payouts.method"),
        cell: (row) => {
          const labelMap: Record<string, string> = {
            bank: t("affiliate.payouts.methodBank"),
            paypal: t("affiliate.payouts.methodPaypal"),
            bkash: t("affiliate.payouts.methodBkash"),
            mtn_momo: t("affiliate.payouts.methodMtnMomo"),
            store_credit: t("affiliate.payouts.methodStoreCredit"),
          };
          return (
            <span className="text-xs">
              {labelMap[row.method] ?? CHECKOUT_GATEWAY_LABELS[row.method as CheckoutGatewayId] ?? row.method}
            </span>
          );
        },
        className: "w-[140px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
      {
        id: "amount",
        header: t("affiliate.payouts.admin.amount"),
        cell: (row) => <span className="font-medium">{money(row.amount, row.currency)}</span>,
        className: "w-[120px] text-right",
        headerClassName: "text-right",
      },
      {
        id: "bonus",
        header: t("affiliate.payouts.admin.bonus"),
        cell: (row) => <span>{row.bonusAmount ? money(row.bonusAmount, row.currency) : "—"}</span>,
        className: "w-[110px] text-right hidden lg:table-cell",
        headerClassName: "hidden lg:table-cell text-right",
      },
      {
        id: "period",
        header: t("affiliate.payouts.admin.period"),
        cell: (row) => <span className="text-xs text-muted-foreground">{date(row.periodEnd)}</span>,
        className: "w-[130px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
      {
        id: "status",
        header: t("admin.affiliatesPage.table.status"),
        cell: (row) => <StatusBadge status={row.status} label={statusLabel[row.status] ?? row.status} />,
        className: "w-[120px]",
      },
    ],
    [t, money, date, statusLabel],
  );

  const tabs = useMemo<DataTableTab[]>(
    () => [
      { id: "all", label: t("common.all") },
      { id: "draft", label: statusLabel.draft },
      { id: "processing", label: statusLabel.processing },
      { id: "paid", label: statusLabel.paid },
      { id: "failed", label: statusLabel.failed },
      { id: "cancelled", label: statusLabel.cancelled },
      { id: "returned", label: statusLabel.returned },
    ],
    [t, statusLabel],
  );

  const exportCsvAction = useMemo<DataTableAction>(
    () => ({
      id: "toolbar-export",
      label: t("affiliate.payouts.admin.exportCsv"),
      icon: <Download className="h-4 w-4" />,
      variant: "outline",
      onClick: () => {
        window.location.href = "/api/admin/affiliates/payouts/export";
      },
    }),
    [t],
  );

  const yearlyExportAction = useMemo<DataTableAction>(() => {
    const currentYear = new Date().getUTCFullYear();
    const years = [currentYear, currentYear - 1, currentYear - 2, currentYear - 3];
    return {
      id: "toolbar-export-yearly",
      label: t("affiliate.payouts.admin.exportYearlyCsv"),
      icon: <CalendarDays className="h-4 w-4" />,
      variant: "outline",
      items: years.map((year) => ({
        id: `export-yearly-${year}`,
        label: String(year),
        onClick: () => {
          window.location.href = `/api/admin/affiliates/payouts/export/yearly?year=${year}`;
        },
      })),
    };
  }, [t]);

  const rowActions = useCallback(
    (row: AdminAffiliatePayoutListItem): DataTableAction[] => {
      if (!canManagePayouts || !RECORDABLE_STATUSES.has(row.status)) return [];
      return [
        {
          id: "record",
          label: t("affiliate.payouts.admin.record"),
          icon: <Banknote className="h-4 w-4" />,
          onClick: () => {
            setSelected({
              _id: row._id,
              version: row.version,
              status: row.status,
              method: row.method,
              currency: row.currency,
              amount: row.amount,
              bonusAmount: row.bonusAmount,
              payeeSnapshot: row.payeeSnapshot,
            });
            setDialogOpen(true);
          },
        },
      ];
    },
    [t, canManagePayouts],
  );

  return (
    <>
      <DataTable<AdminAffiliatePayoutListItem>
        {...buildAdminCommerceTableHeader({
          title: t("affiliate.payouts.title"),
          importExportAction: canManagePayouts ? exportCsvAction : undefined,
        })}
        toolbarActions={canManagePayouts ? [exportCsvAction, yearlyExportAction] : []}
        data={list.items}
        columns={columns}
        keyField="_id"
        isLoading={list.isLoading}
        loadingMode="rows"
        searchable
        searchPlaceholder={t("admin.affiliatesPage.table.searchPlaceholder")}
        searchValue={list.search}
        onSearchChange={list.handleSearchChange}
        tabs={tabs}
        activeTab={list.activeTab}
        onTabChange={list.handleTabChange}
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
        emptyMessage={t("affiliate.payouts.admin.empty")}
        className="overflow-hidden [&_thead_th]:text-xs [&_tbody_td]:text-xs"
      />
      <RecordAffiliatePayoutDialog
        payout={selected}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onUpdated={list.refetch}
      />
    </>
  );
}
