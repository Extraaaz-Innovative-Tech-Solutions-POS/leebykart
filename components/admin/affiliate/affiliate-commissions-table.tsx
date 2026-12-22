"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { Receipt } from "lucide-react";
import Link from "@/components/language/link";
import { useListNavigation } from "@/hooks/use-list-navigation";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import {
  DataTable,
  type DataTableColumn,
  type DataTableFilter,
} from "@/components/ui/data-table";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { periodPickerConfig } from "@/components/admin/period-picker-config";
import { formatCurrency } from "@/lib/intl/money";
import type { AdminCommissionListItem } from "@/lib/affiliate/affiliate-commission-admin-list";

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  approved: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-300",
  paid: "bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300",
  reversed: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
  rejected: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

/**
 * The Commissions table: order, affiliate, vendor, base/rate/amount, status
 * and expected approval date. Shared between the admin tab (`area="admin"`)
 * and, from P3-2, the vendor's own commissions screen (`area="vendor"`,
 * where the affiliate column and cross-affiliate filter are hidden since a
 * vendor sees only their own consignments' rows).
 */
export function AffiliateCommissionsTable({
  locale,
  area,
  currency,
  data,
  pagination,
  engineAvailable,
  affiliateOptions,
}: {
  locale: string;
  area: "admin" | "vendor";
  currency: string;
  data: AdminCommissionListItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  engineAvailable: boolean;
  affiliateOptions?: { label: string; value: string }[];
}) {
  const t = useTranslations();
  const tOr = useFallbackTranslator(t);
  const now = useMemo(() => new Date(), []);

  const list = useListNavigation<AdminCommissionListItem>({
    items: data,
    pagination: {
      page: pagination.page,
      limit: pagination.limit,
      total: pagination.total,
      totalPages: pagination.totalPages,
    },
    filterIds: area === "admin" ? ["status", "affiliate", "date"] : ["status", "date"],
    defaultSortBy: "createdAt",
  });

  const money = (amount: number) => formatCurrency(amount, currency, locale);

  const columns = useMemo<DataTableColumn<AdminCommissionListItem>[]>(() => {
    const base: DataTableColumn<AdminCommissionListItem>[] = [
      {
        id: "order",
        header: t("admin.affiliatesPage.commissionsTable.order"),
        cell: (row) => (
          <Link
            href={`/admin/orders/${row.orderId}`}
            className="font-medium text-slate-700 hover:text-blue-600 hover:underline dark:text-slate-300 dark:hover:text-blue-400"
            onClick={(e) => e.stopPropagation()}
          >
            {row.orderNumber || `#${row.orderId.slice(-6)}`}
          </Link>
        ),
        className: "w-[130px]",
      },
    ];
    if (area === "admin") {
      base.push({
        id: "affiliate",
        header: t("admin.affiliatesPage.table.affiliate"),
        cell: (row) => <span className="truncate">{row.affiliateName || "—"}</span>,
        className: "w-[180px]",
      });
    } else {
      // The vendor's own view: the affiliate's tracking code only, never a
      // name or email — this screen must never let a vendor identify, let
      // alone contact, an affiliate they did not refer themselves.
      base.push({
        id: "affiliateCode",
        header: tOr("vendor.affiliatesPage.report.commissionsTable.affiliateCode", "Affiliate code"),
        cell: (row) => <span className="font-mono text-xs">{row.affiliateCode || "—"}</span>,
        className: "w-[140px]",
      });
    }
    base.push(
      {
        id: "vendor",
        header: t("admin.affiliatesPage.commissionsTable.vendor"),
        cell: (row) => <span>{row.vendorName ?? t("admin.affiliatesPage.commissionsTable.house")}</span>,
        className: "w-[150px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
      {
        id: "base",
        header: t("admin.affiliatesPage.commissionsTable.base"),
        cell: (row) => <span>{money(row.baseAmount)}</span>,
        className: "w-[110px] text-right hidden lg:table-cell",
        headerClassName: "hidden lg:table-cell text-right",
      },
      {
        id: "rate",
        header: t("admin.affiliatesPage.commissionsTable.rate"),
        cell: (row) => <span>{row.rate.toLocaleString(locale, { maximumFractionDigits: 2 })}%</span>,
        className: "w-[80px] text-right hidden lg:table-cell",
        headerClassName: "hidden lg:table-cell text-right",
      },
      {
        id: "amount",
        header: t("admin.affiliatesPage.commissionsTable.amount"),
        cell: (row) => <span className="font-medium">{money(row.amount)}</span>,
        className: "w-[110px] text-right",
        headerClassName: "text-right",
      },
      {
        id: "status",
        header: t("admin.affiliatesPage.table.status"),
        cell: (row) => (
          <span
            className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[12px] font-medium ${STATUS_STYLES[row.status] ?? STATUS_STYLES.pending}`}
          >
            {t(`admin.affiliatesPage.commissionStatus.${row.status}`)}
          </span>
        ),
        className: "w-[110px]",
      },
      {
        id: "holdUntil",
        header: t("admin.affiliatesPage.commissionsTable.expectedApproval"),
        cell: (row) => (
          <span className="text-xs text-muted-foreground">
            {row.holdUntil ? new Date(row.holdUntil).toLocaleDateString(locale) : "—"}
          </span>
        ),
        className: "w-[130px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
    );
    return base;
  }, [t, tOr, locale, area, currency]);

  const filters: DataTableFilter[] = [
    {
      id: "status",
      label: t("admin.affiliatesPage.table.status"),
      type: "select",
      options: [
        { label: t("common.all"), value: "all" },
        { label: t("admin.affiliatesPage.commissionStatus.pending"), value: "pending" },
        { label: t("admin.affiliatesPage.commissionStatus.approved"), value: "approved" },
        { label: t("admin.affiliatesPage.commissionStatus.paid"), value: "paid" },
        { label: t("admin.affiliatesPage.commissionStatus.reversed"), value: "reversed" },
        { label: t("admin.affiliatesPage.commissionStatus.rejected"), value: "rejected" },
      ],
    },
    {
      id: "date",
      label: tOr("admin.affiliatesPage.commissionsTable.date", "Date"),
      type: "date",
      date: { locale, ...periodPickerConfig(tOr, locale, now), maxDate: now },
    },
  ];
  if (area === "admin" && affiliateOptions) {
    filters.splice(1, 0, {
      id: "affiliate",
      label: t("admin.affiliatesPage.table.affiliate"),
      type: "select",
      options: [{ label: t("common.all"), value: "all" }, ...affiliateOptions],
    });
  }

  return (
    <DataTable<AdminCommissionListItem>
      {...buildAdminCommerceTableHeader({ title: t("admin.affiliatesPage.commissionsTable.title") })}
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
      emptyIcon={<Receipt className="h-8 w-8" />}
      emptyMessage={
        engineAvailable
          ? t("admin.affiliatesPage.commissionsTable.empty")
          : t("admin.affiliatesPage.commissionsTable.engineNotReady")
      }
      className="overflow-hidden [&_thead_th]:text-xs [&_tbody_td]:text-xs"
    />
  );
}
