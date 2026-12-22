"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Eye, RotateCcw, X } from "lucide-react";
import { useListNavigation } from "@/hooks/use-list-navigation";
import {
  DataTable,
  type DataTableAction,
  type DataTableColumn,
  type DataTableFilter,
} from "@/components/ui/data-table";
import { TextCell } from "@/components/ui/data-table/cell-renderers";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import {
  ReferralDecisionDialog,
  type ReferralFraudDecisionAction,
} from "@/components/admin/affiliate/referral-decision-dialog";
import type { AdminReferralListItem } from "@/lib/affiliate/referrals-admin-list";

const DECISION_STYLES: Record<string, string> = {
  auto: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-300",
  review: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  deny: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

function DecisionBadge({ decision, label }: { decision: string; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[12px] font-medium ${DECISION_STYLES[decision] ?? DECISION_STYLES.review}`}
    >
      {label}
    </span>
  );
}

// Where the referral is in its life, beside the fraud decision: a cleared
// referral can still be waiting on its hold, rewarded, or taken back.
const STATUS_STYLES: Record<string, string> = {
  signed_up: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  rewarded: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-300",
  rejected: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
  expired: "bg-slate-100 text-slate-600 dark:bg-slate-500/20 dark:text-slate-400",
  revoked: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};
const STATUS_KEYS = ["signed_up", "pending", "rewarded", "rejected", "expired", "revoked"] as const;

const SIGNAL_KEYS = [
  "exact_identity_match",
  "same_shipping_address",
  "same_ip_and_user_agent",
  "same_ip",
  "similar_email",
  "disposable_email_domain",
  "ip_order_burst",
  "referrer_weekly_burst",
  "order_refunded",
  "revoked_after_reward",
  "not_new_customer",
] as const;

interface ReferralsDataTableProps {
  locale: string;
  data: AdminReferralListItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  canManage: boolean;
}

export function ReferralsDataTable({ locale, data, pagination, canManage }: ReferralsDataTableProps) {
  const t = useTranslations();
  const [decisionDialog, setDecisionDialog] = useState<{
    referral: AdminReferralListItem;
    action: ReferralFraudDecisionAction;
  } | null>(null);

  const list = useListNavigation<AdminReferralListItem>({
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

  const basePath = `/${locale}/admin/orders`;

  const signalLabel = useCallback(
    (signal: string) =>
      (SIGNAL_KEYS as readonly string[]).includes(signal)
        ? t(`admin.affiliatesPage.referrals.signals.${signal}`)
        : signal,
    [t],
  );

  const columns = useMemo<DataTableColumn<AdminReferralListItem>[]>(
    () => [
      {
        id: "referrer",
        header: t("admin.affiliatesPage.referrals.table.referrer"),
        cell: (row) => (
          <div className="min-w-0">
            <TextCell
              value={row.referrerName || row.referrerEmail}
              truncate
              maxWidth="180px"
              className="font-medium text-slate-700 dark:text-slate-300"
            />
            {row.referrerName ? (
              <p className="truncate text-xs text-muted-foreground" style={{ maxWidth: "180px" }}>
                {row.referrerEmail}
              </p>
            ) : null}
          </div>
        ),
        className: "w-[200px]",
      },
      {
        id: "friend",
        header: t("admin.affiliatesPage.referrals.table.friend"),
        cell: (row) => <TextCell value={row.friendLabel} truncate maxWidth="160px" />,
        className: "w-[170px] hidden sm:table-cell",
        headerClassName: "hidden sm:table-cell",
      },
      {
        id: "order",
        header: t("admin.affiliatesPage.referrals.table.order"),
        cell: (row) =>
          row.orderId ? (
            <a href={`${basePath}/${row.orderId}`} className="text-primary hover:underline">
              {row.orderNumber || `#${row.orderId.slice(-6)}`}
            </a>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        className: "w-[120px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
      {
        id: "score",
        header: t("admin.affiliatesPage.referrals.table.score"),
        cell: (row) => <span>{row.score ?? "—"}</span>,
        className: "w-[80px] text-center",
        headerClassName: "text-center",
      },
      {
        id: "signals",
        header: t("admin.affiliatesPage.referrals.table.signals"),
        cell: (row) =>
          row.signals.length ? (
            <TextCell value={row.signals.map(signalLabel).join(", ")} truncate maxWidth="260px" />
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        className: "w-[260px] hidden lg:table-cell",
        headerClassName: "hidden lg:table-cell",
      },
      {
        id: "referralStatus",
        header: t("admin.affiliatesPage.referrals.table.status"),
        cell: (row) =>
          (STATUS_KEYS as readonly string[]).includes(row.status) ? (
            <span
              className={`inline-flex items-center rounded-sm px-2 py-1 text-[12px] font-medium ${STATUS_STYLES[row.status]}`}
            >
              {t(`admin.affiliatesPage.referrals.status.${row.status}`)}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        className: "w-[110px]",
      },
      {
        id: "decision",
        header: t("admin.affiliatesPage.referrals.table.decision"),
        cell: (row) =>
          row.decision ? (
            <DecisionBadge
              decision={row.decision}
              label={t(`admin.affiliatesPage.referrals.decision.${row.decision}`)}
            />
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        className: "w-[110px]",
      },
      {
        id: "createdAt",
        header: t("admin.affiliatesPage.referrals.table.date"),
        cell: (row) => (
          <span className="text-xs text-muted-foreground">
            {new Date(row.createdAt).toLocaleDateString(locale)}
          </span>
        ),
        className: "w-[110px] hidden md:table-cell",
        headerClassName: "hidden md:table-cell",
      },
    ],
    [t, locale, basePath, signalLabel],
  );

  const filters: DataTableFilter[] = [
    {
      id: "status",
      label: t("admin.affiliatesPage.referrals.table.decision"),
      type: "select",
      options: [
        { label: t("common.all"), value: "all" },
        { label: t("admin.affiliatesPage.referrals.filters.needsReview"), value: "needsReview" },
        { label: t("admin.affiliatesPage.referrals.decision.auto"), value: "auto" },
        { label: t("admin.affiliatesPage.referrals.decision.deny"), value: "deny" },
      ],
    },
  ];

  const rowActions = useCallback(
    (row: AdminReferralListItem): DataTableAction[] => {
      const actions: DataTableAction[] = [];
      if (row.orderId) {
        actions.push({
          id: "view",
          label: t("common.viewDetails"),
          icon: <Eye className="h-4 w-4" />,
          href: `${basePath}/${row.orderId}`,
        });
      }
      if (canManage && row.decision === "review") {
        actions.push({
          id: "approve",
          label: t("admin.affiliatesPage.referrals.actions.approve"),
          icon: <Check className="h-4 w-4" />,
          onClick: () => setDecisionDialog({ referral: row, action: "approve" }),
        });
        actions.push({
          id: "deny",
          label: t("admin.affiliatesPage.referrals.actions.deny"),
          icon: <X className="h-4 w-4" />,
          variant: "destructive",
          onClick: () => setDecisionDialog({ referral: row, action: "deny" }),
        });
      }
      if (canManage && row.status === "rewarded") {
        actions.push({
          id: "revoke",
          label: t("admin.affiliatesPage.referrals.actions.revoke"),
          icon: <RotateCcw className="h-4 w-4" />,
          variant: "destructive",
          onClick: () => setDecisionDialog({ referral: row, action: "revoke" }),
        });
      }
      return actions;
    },
    [basePath, canManage, t],
  );

  return (
    <>
      <DataTable<AdminReferralListItem>
        {...buildAdminCommerceTableHeader({ title: t("admin.affiliatesPage.referrals.table.title") })}
        data={list.items}
        columns={columns}
        keyField="_id"
        isLoading={list.isLoading}
        loadingMode="rows"
        searchable
        searchPlaceholder={t("admin.affiliatesPage.referrals.table.searchPlaceholder")}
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
        emptyMessage={t("admin.affiliatesPage.referrals.table.empty")}
        className="overflow-hidden [&_thead_th]:text-xs [&_tbody_td]:text-xs"
      />
      <ReferralDecisionDialog
        referral={decisionDialog?.referral ?? null}
        action={decisionDialog?.action ?? null}
        onOpenChange={(open) => !open && setDecisionDialog(null)}
        onDecided={() => list.refetch()}
      />
    </>
  );
}
