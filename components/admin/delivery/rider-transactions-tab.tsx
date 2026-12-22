"use client";

import { Download, Receipt } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "@/components/language/link";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { periodPickerConfig } from "@/components/admin/period-picker-config";
import { DataTable, parseRangeValue, type DataTableColumn, type DataTableFilter } from "@/components/ui/data-table";
import { useApiList } from "@/hooks/use-api-list";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { toDayString } from "@/lib/admin/dashboard-period";
import { resolveDateFilter } from "@/lib/date-filter";
import type { StatementRow } from "@/lib/delivery/statement";
import { ENTRY_TYPE_LABEL } from "@/lib/delivery/statement-labels";
import { cn } from "@/lib/utils";
import { useCurrency } from "@/providers/currency-provider";
import { ListTime } from "./delivery-cells";

/**
 * The table's filters as the statement route takes them: the period as two
 * days, the amount as its two ends.
 */
function statementQuery(params: Record<string, string>): Record<string, string> {
  const { date, amount, ...rest } = params;
  const query: Record<string, string> = { ...rest };
  const period = resolveDateFilter(date);
  if (period) {
    query.from = toDayString(period.from);
    query.to = toDayString(period.to);
  }
  const range = parseRangeValue(amount);
  if (range?.min != null) query.minAmount = String(range.min);
  if (range?.max != null) query.maxAmount = String(range.max);
  return query;
}

/**
 * A rider's Transactions tab (/admin/riders/[id]): every wallet entry, payouts
 * and cash handovers among them, filtered by type, book, days (the store's
 * own) and amount, with the balance after each line, a page at a time from
 * GET /api/admin/riders/[id]/statement. The CSV is the same filtered list.
 */
export function RiderTransactionsTab({ riderId }: { riderId: string }) {
  const locale = useLocale();
  const tOr = useFallbackTranslator(useTranslations());
  const { formatPrice } = useCurrency();
  const url = `/api/admin/riders/${riderId}/statement`;
  const list = useApiList<StatementRow>({
    url,
    filterIds: ["type", "book", "date", "amount"],
    toQuery: statementQuery,
    errorMessage: "The transactions could not be loaded.",
  });

  const exportCsv = () => {
    const filters = Object.entries(list.query).filter(([name]) => name !== "page" && name !== "limit");
    const link = document.createElement("a");
    link.href = `${url}?${new URLSearchParams([...filters, ["format", "csv"]]).toString()}`;
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const header = buildAdminCommerceTableHeader({
    title: "Transactions",
    importExportAction: {
      id: "export",
      label: "Export CSV",
      icon: <Download className="h-4 w-4" />,
      variant: "outline",
      onClick: exportCsv,
    },
  });

  // Built on every render rather than memoised: "today" in the date picker
  // moves at midnight, and the page can stay open past it.
  const now = new Date();
  const filters: DataTableFilter[] = [
    {
      id: "type",
      label: "Type",
      type: "select",
      options: [
        { label: "All types", value: "all" },
        ...Object.entries(ENTRY_TYPE_LABEL).map(([value, label]) => ({ label, value })),
      ],
    },
    {
      id: "book",
      label: "Book",
      type: "select",
      options: [
        { label: "Both books", value: "all" },
        { label: "Own", value: "own" },
        { label: "Marketplace", value: "marketplace" },
      ],
    },
    {
      id: "date",
      label: "Date",
      type: "date",
      date: { locale, ...periodPickerConfig(tOr, locale, now), maxDate: now },
    },
    {
      id: "amount",
      label: "Amount",
      type: "range",
      range: {
        minLabel: "From",
        maxLabel: "To",
        applyLabel: "Apply",
        clearLabel: "Clear",
        format: (min, max) =>
          min === null ? `Up to ${formatPrice(max ?? 0)}` : max === null ? `${formatPrice(min)} or more` : `${formatPrice(min)} – ${formatPrice(max)}`,
      },
    },
  ];

  const columns: DataTableColumn<StatementRow>[] = [
    {
      id: "date",
      header: "Date",
      cell: (row) => (
        <span className="text-sm">
          <ListTime iso={row.createdAt} />
        </span>
      ),
    },
    {
      id: "type",
      header: "Type",
      cell: (row) => (
        <div className="min-w-0 max-w-64">
          <div className="font-medium">{row.label}</div>
          {row.book ? <div className="text-xs capitalize text-muted-foreground">{row.book}</div> : null}
          {row.note ? <div className="truncate text-xs text-muted-foreground">{row.note}</div> : null}
        </div>
      ),
    },
    {
      id: "reference",
      header: "Reference",
      cell: (row) => (
        <div className="text-sm">
          {row.orderId ? (
            <Link href={`/admin/orders/${row.orderId}`} className="hover:text-blue-600 hover:underline">
              Order #{row.orderNumber ?? row.orderId.slice(-6)}
            </Link>
          ) : null}
          {row.payoutId ? (
            <div>
              <Link
                href={`/admin/rider-payouts?search=${encodeURIComponent(row.payoutNumber ?? "")}`}
                className="hover:text-blue-600 hover:underline"
              >
                Payout {row.payoutNumber ?? row.payoutId.slice(-6)}
              </Link>
            </div>
          ) : null}
          {row.handoverId ? <div className="text-muted-foreground">Handover {row.handoverId.slice(-6)}</div> : null}
          {!row.orderId && !row.payoutId && !row.handoverId ? <span className="text-muted-foreground">—</span> : null}
        </div>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      cell: (row) => (
        <span
          className={cn(
            row.movement < 0 && "text-red-700 dark:text-red-300",
            row.movement > 0 && "text-green-700 dark:text-green-300",
          )}
        >
          {row.movement > 0 ? "+" : row.movement < 0 ? "−" : ""}
          {formatPrice(row.amount)}
        </span>
      ),
      className: "text-right tabular-nums",
    },
    {
      id: "balance",
      header: "Balance",
      cell: (row) => formatPrice(row.balance),
      className: "text-right tabular-nums",
    },
  ];

  return (
    <DataTable
      data={list.items}
      columns={columns}
      keyField="id"
      isLoading={list.isLoading}
      loadingMode="rows"
      title={header.title}
      actions={header.actions}
      filters={filters}
      filterValues={list.filters}
      onFilterChange={list.handleFilterChange}
      toolbarActions={header.toolbarActions}
      toolbarLayout={header.toolbarLayout}
      tabsVariant={header.tabsVariant}
      filtersVariant={header.filtersVariant}
      appearance={header.appearance}
      stackedTopControls={header.stackedTopControls}
      showToolbarSortButton={header.showToolbarSortButton}
      // No "Showing 0 of 0" before the first page has arrived.
      pagination={list.meta ? list.pagination : undefined}
      onPageChange={list.handlePageChange}
      onPageSizeChange={list.handlePageSizeChange}
      emptyMessage="No transactions match."
      emptyDescription="Every wallet entry for this rider shows here, payouts and cash handovers included, with the balance after each one."
      emptyIcon={<Receipt className="h-8 w-8" />}
    />
  );
}
