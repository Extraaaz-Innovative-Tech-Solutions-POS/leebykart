"use client";

import { useMemo, useState } from "react";
import { HandCoins, ShieldCheck } from "lucide-react";
import Link from "@/components/language/link";
import { useListNavigation } from "@/hooks/use-list-navigation";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CurrencyCell,
  DataTable,
  type DataTableAction,
  type DataTableColumn,
  type DataTableFilter,
  type DataTableTab,
} from "@/components/ui/data-table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast-notification";
import { useCurrency } from "@/providers/currency-provider";
import { ApiClientError, apiClient, describeApiError } from "@/lib/api/client";
import type { RiderOption } from "@/lib/delivery/rider-list";
import type { RiderPayoutListRow } from "@/lib/delivery/rider-payout-list";
import { ListTime } from "./delivery-cells";

/**
 * What the store pays its riders (/admin/rider-payouts, module spec §9, §19):
 * the requests riders made from the app, the payouts waiting to be paid, and
 * the ones done. The store sends the money itself and records here how and
 * with what reference; nothing is pushed to a bank or a wallet. The page
 * fetches the rows on the server from the query string
 * (rider-payouts-list-view.tsx); every control here is a navigation. Plain
 * English like the rest of Delivery.
 */

const STATUS_LABEL: Record<string, string> = {
  requested: "Requested",
  pending: "Waiting to be paid",
  paid: "Paid",
  failed: "Did not arrive",
  cancelled: "Cancelled",
};
const SOURCE_LABEL: Record<string, string> = {
  store: "By the store",
  rider_request: "Rider's request",
  schedule: "Scheduled",
  handover: "Netted from cash",
};
const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  mobile_wallet: "Mobile wallet",
  netted: "Netted from cash",
};

const TABS: DataTableTab[] = [
  { id: "all", label: "All" },
  { id: "requested", label: "Requests" },
  { id: "pending", label: "Waiting" },
  { id: "paid", label: "Paid" },
  { id: "failed", label: "Did not arrive" },
  { id: "cancelled", label: "Cancelled" },
];

function StatusBadge({ status }: { status: string }) {
  const label = STATUS_LABEL[status] ?? status;
  if (status === "paid") {
    return <Badge className="border-transparent bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-300">{label}</Badge>;
  }
  if (status === "requested") return <Badge>{label}</Badge>;
  if (status === "failed") return <Badge variant="destructive">{label}</Badge>;
  return <Badge variant="secondary">{label}</Badge>;
}

type Action =
  | { kind: "pay"; payout: RiderPayoutListRow }
  | { kind: "below_minimum"; payout: RiderPayoutListRow }
  | { kind: "fail"; payout: RiderPayoutListRow }
  | null;

export function RiderPayouts({
  data,
  pagination,
  riders,
  canPay,
}: {
  data: RiderPayoutListRow[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  /** For the rider filter. */
  riders: RiderOption[];
  /** Pay riders: approve, record, cancel and mark payouts. */
  canPay: boolean;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [action, setAction] = useState<Action>(null);
  const list = useListNavigation<RiderPayoutListRow>({ items: data, pagination, filterIds: ["source", "rider"] });

  const patch = async (payout: RiderPayoutListRow, body: Record<string, unknown>, done: string) => {
    setBusyId(payout.id);
    try {
      await apiClient.patch(`/api/admin/rider-payouts/${payout.id}`, body);
      toast.success(done);
      setAction(null);
      list.refetch();
    } catch (error) {
      if (body.action === "approve" && error instanceof ApiClientError && error.details?.reason === "PAYOUT_BELOW_MINIMUM") {
        setAction({ kind: "below_minimum", payout });
      } else {
        toast.error(describeApiError(error, "That could not be done."));
      }
    } finally {
      setBusyId(null);
    }
  };

  const header = buildAdminCommerceTableHeader({
    title: "Rider payouts",
    secondaryActions: [
      {
        id: "guarantees",
        label: "Guarantees paid",
        icon: <ShieldCheck className="h-4 w-4" />,
        href: "/admin/rider-payouts/guarantees",
      },
    ],
  });

  const filters = useMemo<DataTableFilter[]>(
    () => [
      {
        id: "source",
        label: "How it began",
        type: "select",
        options: [
          { label: "Any way", value: "all" },
          ...Object.entries(SOURCE_LABEL).map(([value, label]) => ({ label, value })),
        ],
      },
      {
        id: "rider",
        label: "Rider",
        type: "select",
        options: [
          { label: "All riders", value: "all" },
          ...riders.map((rider) => ({ label: rider.name, value: rider.id })),
        ],
      },
    ],
    [riders],
  );

  const columns: DataTableColumn<RiderPayoutListRow>[] = [
    {
      id: "payout",
      header: "Payout",
      cell: (row) => (
        <div className="min-w-0">
          <div className="font-medium">{row.number}</div>
          <div className="text-xs text-muted-foreground">
            {SOURCE_LABEL[row.source] ?? row.source} · <ListTime iso={row.createdAt} />
          </div>
        </div>
      ),
    },
    {
      id: "rider",
      header: "Rider",
      cell: (row) => (
        <div className="min-w-0 max-w-55">
          <Link href={`/admin/riders/${row.riderId}`} className="hover:text-blue-600 hover:underline">
            {row.riderName ?? "Rider"}
          </Link>
          {row.note ? <div className="truncate text-xs text-muted-foreground">{row.note}</div> : null}
        </div>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      cell: (row) => <CurrencyCell value={row.amount} />,
      className: "text-right font-medium tabular-nums",
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <div className="min-w-0 max-w-55 whitespace-normal">
          <StatusBadge status={row.status} />
          {row.failureReason ? <div className="mt-1 text-xs text-muted-foreground">{row.failureReason}</div> : null}
        </div>
      ),
    },
    {
      id: "method",
      header: "How",
      cell: (row) =>
        row.method ? (
          <div>
            <div>{METHOD_LABEL[row.method] ?? row.method}</div>
            {row.reference ? <div className="text-xs text-muted-foreground">{row.reference}</div> : null}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
  ];

  // The step a payout waits for comes first; the rest wait in its menu.
  const rowActions = (row: RiderPayoutListRow): DataTableAction[] => {
    const disabled = busyId === row.id;
    const approve: DataTableAction = {
      id: "approve",
      label: "Approve",
      disabled,
      onClick: () => void patch(row, { action: "approve" }, "Approved. It waits to be paid."),
    };
    const pay: DataTableAction = {
      id: "pay",
      label: "Record paid",
      disabled,
      onClick: () => setAction({ kind: "pay", payout: row }),
    };
    const cancel: DataTableAction = {
      id: "cancel",
      label: "Cancel",
      variant: "destructive",
      disabled,
      onClick: () => void patch(row, { action: "cancel" }, "Cancelled."),
    };
    if (row.status === "requested") return [approve, pay, cancel];
    if (row.status === "pending") return [pay, cancel];
    if (row.status === "paid") {
      return [{ id: "fail", label: "Did not arrive", disabled, onClick: () => setAction({ kind: "fail", payout: row }) }];
    }
    return [];
  };

  return (
    <>
      <DataTable
        data={list.items}
        columns={columns}
        keyField="id"
        isLoading={list.isLoading}
        loadingMode="rows"
        title={header.title}
        actions={header.actions}
        tabs={TABS}
        activeTab={list.activeTab}
        onTabChange={list.handleTabChange}
        searchable
        searchPlaceholder="Search by payout number or rider"
        searchValue={list.search}
        onSearchChange={list.handleSearchChange}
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
        sortColumn={list.sortBy}
        sortDirection={list.sortOrder}
        onSortChange={list.handleSortChange}
        pagination={list.pagination}
        onPageChange={list.handlePageChange}
        onPageSizeChange={list.handlePageSizeChange}
        rowActions={canPay ? rowActions : undefined}
        rowActionsHeader="Action"
        rowActionsVariant="split"
        emptyMessage="No payouts here."
        emptyDescription="Riders ask for their earnings from the app, or you pay them from a rider's page. You send the money yourself, then record here how and with what reference."
        emptyIcon={<HandCoins className="h-8 w-8" />}
      />

      <PayDialog
        payout={action?.kind === "pay" ? action.payout : null}
        busy={busyId !== null}
        onClose={() => setAction(null)}
        onPay={(payout, method, reference) =>
          void patch(payout, { action: "pay", method, ...(reference ? { reference } : {}) }, "Recorded as paid.")
        }
      />
      <BelowMinimumDialog
        payout={action?.kind === "below_minimum" ? action.payout : null}
        busy={busyId !== null}
        onClose={() => setAction(null)}
        onApprove={(payout, reason) =>
          void patch(payout, { action: "approve", overrideMinimum: { reason } }, "Approved. It waits to be paid.")
        }
      />
      <FailDialog
        payout={action?.kind === "fail" ? action.payout : null}
        busy={busyId !== null}
        onClose={() => setAction(null)}
        onFail={(payout, reason) => void patch(payout, { action: "fail", reason }, "Marked as not arrived. The amount is back in their earnings.")}
      />
    </>
  );
}

function PayDialog(props: {
  payout: RiderPayoutListRow | null;
  busy: boolean;
  onClose: () => void;
  onPay: (payout: RiderPayoutListRow, method: string, reference: string) => void;
}) {
  const { formatPrice } = useCurrency();
  const [method, setMethod] = useState("bank_transfer");
  const [reference, setReference] = useState("");
  const { payout } = props;
  return (
    <Dialog open={Boolean(payout)} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record {payout?.number} as paid</DialogTitle>
          <DialogDescription>
            {payout ? `${formatPrice(payout.amount)} to ${payout.riderName ?? "the rider"}. ` : ""}
            Send the money first; this records that you did, and takes it out of their earnings.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="payout-method">How you paid</Label>
            <NativeSelect id="payout-method" className="w-full" value={method} onChange={(event) => setMethod(event.target.value)}>
              <option value="bank_transfer">Bank transfer</option>
              <option value="mobile_wallet">Mobile wallet</option>
              <option value="cash">Cash</option>
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="payout-reference">Reference (optional)</Label>
            <Input
              id="payout-reference"
              placeholder="Transaction id or receipt number"
              maxLength={200}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={props.busy || !payout} onClick={() => payout && props.onPay(payout, method, reference.trim())}>
            Record paid
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BelowMinimumDialog(props: {
  payout: RiderPayoutListRow | null;
  busy: boolean;
  onClose: () => void;
  onApprove: (payout: RiderPayoutListRow, reason: string) => void;
}) {
  const { formatPrice } = useCurrency();
  const [reason, setReason] = useState("");
  const { payout } = props;
  return (
    <Dialog open={Boolean(payout)} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{payout?.number} is below the minimum</DialogTitle>
          <DialogDescription>
            {payout ? `${formatPrice(payout.amount)} is less than the rider's minimum payout. ` : ""}
            Approve it anyway with a reason, kept in the audit log.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="payout-override-reason">Why approve below the minimum</Label>
          <Input id="payout-override-reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={props.busy || !payout || reason.trim().length < 3}
            onClick={() => payout && props.onApprove(payout, reason.trim())}
          >
            Approve anyway
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FailDialog(props: {
  payout: RiderPayoutListRow | null;
  busy: boolean;
  onClose: () => void;
  onFail: (payout: RiderPayoutListRow, reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const { payout } = props;
  return (
    <Dialog open={Boolean(payout)} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{payout?.number} did not arrive</DialogTitle>
          <DialogDescription>The amount goes back into the rider&apos;s earnings, and they are told.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="payout-failure">What happened</Label>
          <Textarea id="payout-failure" value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={props.busy || !payout || reason.trim().length < 3}
            onClick={() => payout && props.onFail(payout, reason.trim())}
          >
            Mark as not arrived
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
