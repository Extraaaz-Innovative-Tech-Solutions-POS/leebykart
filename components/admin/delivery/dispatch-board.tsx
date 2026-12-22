"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, Loader2, PackagePlus, RefreshCw, Sparkles, Truck, Undo2 } from "lucide-react";
import Link from "@/components/language/link";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { periodPickerConfig } from "@/components/admin/period-picker-config";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CurrencyCell,
  DataTable,
  TextCell,
  type DataTableAction,
  type DataTableBulkAction,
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
import { toast } from "@/components/ui/toast-notification";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useRouter } from "@/hooks/use-locale-navigation";
import { useListNavigation } from "@/hooks/use-list-navigation";
import { apiClient, describeApiError } from "@/lib/api/client";
import type { DispatchBoardRow } from "@/lib/delivery/dispatch-board";
import type { ReadyConsignmentRow } from "@/lib/delivery/dispatch-list";
import type { RiderOption } from "@/lib/delivery/rider-list";
import { cn } from "@/lib/utils";
import { JOB_STATUS_LABEL, JobStatusBadge, OrderCell } from "./delivery-cells";
import { JobChatButton } from "./job-chat";
import { assignWarnings, matchingMessage } from "./dispatch/assign-warnings";
import { waitingReason } from "./dispatch/job-reason";
import { readSelection, replaceSelection } from "./dispatch/map/map-model";
import { RiderPicker, type PickedRider } from "./dispatch/rider-picker";
import { DEFAULT_VIEW, DISPATCH_VIEWS, VIEW_LABEL, VIEW_STATUSES, type DispatchView } from "./dispatch/views";

/** Why an assign, offer or create was refused, in the words a dispatcher acts on. */
export const REFUSAL: Record<string, string> = {
  DELIVERY_OFF: "Rider delivery is switched off. Turn it on in Settings → Delivery.",
  WRONG_BRANCH: "That rider does not work at this job's branch.",
  AT_JOB_LIMIT: "That rider already holds as many jobs as they may.",
  AT_CASH_LIMIT: "That rider holds too much cash for a cash-on-delivery job. Receive a handover first.",
  DOCUMENT_EXPIRED: "That rider's documents have expired.",
  JOB_CHANGED: "This job changed in the meantime. The board has been refreshed.",
  JOB_EXISTS: "This consignment already has a delivery job.",
  NOT_RIDER_ELIGIBLE: "A store rider cannot deliver this consignment.",
  NOT_DISPATCHABLE: "This consignment is not ready to dispatch any more.",
  NOT_UNASSIGNABLE: "The rider has already picked this parcel up.",
  OFFER_MODE_OFF: "Offers are off. Turn on offer mode in Settings → Delivery.",
  OFFER_OPEN: "This job is already offered to a rider.",
};

function refusal(error: unknown, fallback: string) {
  const reason = (error as { details?: { reason?: unknown } })?.details?.reason;
  return (typeof reason === "string" && REFUSAL[reason]) || describeApiError(error, fallback);
}

const EMPTY: Record<DispatchView, { message: string; description?: string }> = {
  attention: {
    message: "Nothing needs attention.",
    description: "Jobs the matching could not place, late jobs and failed delivery attempts wait here.",
  },
  ready: {
    message: "Nothing is waiting for a job.",
    description:
      "Consignments a store rider can carry show here until they have a job. Processing ones get one automatically within a few minutes.",
  },
  queue: {
    message: "No jobs in the queue.",
    description: "A job is created for each consignment once it reaches Processing, and matching hands it to a rider.",
  },
  active: { message: "No jobs out for delivery." },
  done: { message: "No finished jobs." },
};

/** How often the board reloads while it is in front. */
const BOARD_POLL_MS = 15_000;

interface DispatchBoardProps {
  view: DispatchView;
  /** The view's rows, read by the page: jobs, or for "ready" the consignments with none. */
  jobs: DispatchBoardRow[];
  ready: ReadyConsignmentRow[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  /** Every tab's count under the filters. */
  counts: Record<DispatchView, number>;
  /** The view's own order, oldest first for the waiting views. */
  order: "asc" | "desc";
  /** When the page was read: the clock the waiting reasons count from. */
  readAt: number;
  riders: RiderOption[];
  branches: Array<{ id: string; name: string }>;
  zones: Array<{ id: string; name: string }>;
  mode: "direct" | "offer";
  autoAssign: boolean;
  searchRadiusKm: number;
  deliveryOn: boolean;
  /** Assign riders: create, assign, offer, flag, take back and run matching. */
  canAssign: boolean;
}

/**
 * The dispatch board (/admin/dispatch): jobs in views, the exceptions first,
 * and the consignments still waiting for a job, with a live map beside them.
 * The page reads every view on the server from the query string
 * (dispatch-list-view.tsx); every control here is a navigation, and the board
 * reloads itself every 15 seconds while it is in front. A job shown on the map
 * is `?job=` and a rider picked there `?rider=`. Every rule (branch, job and
 * cash limits, the switch, who may be offered) is the server's; the board
 * shows its refusals.
 */
export function DispatchBoard({
  view,
  jobs,
  ready,
  pagination,
  counts,
  order,
  readAt,
  riders,
  branches,
  zones,
  mode,
  autoAssign,
  searchRadiusKm,
  deliveryOn,
  canAssign,
}: DispatchBoardProps) {
  const locale = useLocale();
  const tOr = useFallbackTranslator(useTranslations());
  const router = useRouter();
  const selection = readSelection(useSearchParams());
  const [busy, setBusy] = useState<string | null>(null);
  const [handing, setHanding] = useState<{ kind: "assign" | "offer"; job: DispatchBoardRow } | null>(null);
  const [checked, setChecked] = useState<DispatchBoardRow[]>([]);
  const list = useListNavigation<DispatchBoardRow>({
    items: jobs,
    pagination,
    tabParam: "view",
    filterIds: ["status", "branchId", "zoneId", "riderId", "date"],
    defaultSortOrder: order,
    resetOnTabChange: ["status"],
  });

  // A reload keeps what was checked, but only the rows still on the page count.
  const onPage = new Set(jobs.map((job) => job._id));
  const checkedJobs = checked.filter((job) => onPage.has(job._id));

  // Reload every 15 s while the tab is in front, and as soon as it comes
  // back; never while a write runs. A refresh redraws the board in place.
  const busyRef = useRef<string | null>(null);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible" && busyRef.current === null) router.refresh();
    };
    const timer = window.setInterval(tick, BOARD_POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router]);

  const run = async (
    key: string,
    action: () => Promise<unknown>,
    done: string | ((result: unknown) => string),
    failed: string,
  ) => {
    setBusy(key);
    try {
      const result = await action();
      toast.success(typeof done === "function" ? done(result) : done);
    } catch (error) {
      toast.error(refusal(error, failed));
    } finally {
      setBusy(null);
      list.refetch();
    }
  };

  /** One call per checked job; reports how many went through. */
  const bulk = (key: string, jobIds: string[], call: (id: string) => Promise<unknown>, verb: string) =>
    run(
      key,
      async () => {
        const results = await Promise.allSettled(jobIds.map(call));
        const failed = results.filter((result) => result.status === "rejected").length;
        setChecked([]);
        if (failed === jobIds.length) throw (results[0] as PromiseRejectedResult).reason;
        if (failed > 0) toast.info(`${failed} of ${jobIds.length} job(s) could not be ${verb}.`);
      },
      `${jobIds.length} job(s) updated.`,
      `The jobs could not be ${verb}.`,
    );

  const header = buildAdminCommerceTableHeader({
    title: "Dispatch",
    secondaryActions: [
      {
        id: "refresh",
        label: "Refresh",
        icon: <RefreshCw className={cn("h-4 w-4", list.isLoading && "animate-spin")} />,
        onClick: list.refetch,
        disabled: list.isLoading,
      },
    ],
    addAction: canAssign
      ? {
          id: "matching",
          label: "Run matching now",
          icon: busy === "auto" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />,
          variant: "default",
          disabled: !deliveryOn || busy !== null || counts.queue + counts.attention === 0,
          onClick: () =>
            void run(
              "auto",
              async () => {
                const result = await apiClient.post<{ skipped?: string; assigned: number; unassignable: number }>(
                  "/api/admin/dispatch/auto-assign",
                );
                const message = matchingMessage(result, mode, searchRadiusKm);
                if (message.note) toast.info(message.note);
                return message.done;
              },
              (done) => String(done),
              "Matching failed.",
            ),
        }
      : undefined,
  });

  const tabs: DataTableTab[] = DISPATCH_VIEWS.map((id) => ({
    id,
    label: VIEW_LABEL[id],
    count: counts[id],
  }));

  const statusOptions = VIEW_STATUSES[view];
  // Built on every render rather than memoised: "today" in the date picker
  // moves at midnight, and the board can stay open past it.
  const now = new Date();
  const filters: DataTableFilter[] = [
    ...(statusOptions.length
      ? [
          {
            id: "status",
            label: "Status",
            type: "select" as const,
            options: [
              { label: "Any status", value: "all" },
              ...statusOptions.map((status) => ({ label: JOB_STATUS_LABEL[status], value: status })),
            ],
          },
        ]
      : []),
    // A store with one branch has nothing to choose between.
    ...(branches.length > 1
      ? [
          {
            id: "branchId",
            label: "Branch",
            type: "select" as const,
            options: [
              { label: "All branches", value: "all" },
              ...branches.map((branch) => ({ label: branch.name, value: branch.id })),
            ],
          },
        ]
      : []),
    ...(zones.length
      ? [
          {
            id: "zoneId",
            label: "Zone",
            type: "select" as const,
            options: [
              { label: "All zones", value: "all" },
              ...zones.map((zone) => ({ label: zone.name, value: zone.id })),
              { label: "In no zone", value: "none" },
            ],
          },
        ]
      : []),
    {
      id: "riderId",
      label: "Rider",
      type: "select",
      options: [
        { label: "Any rider", value: "all" },
        ...riders.map((rider) => ({ label: rider.name, value: rider.id })),
      ],
    },
    {
      id: "date",
      label: "Created",
      type: "date",
      date: { locale, ...periodPickerConfig(tOr, locale, now), maxDate: now },
    },
  ];

  const reasonContext = { now: readAt, searchRadiusKm, automatic: mode === "offer" || autoAssign };

  const jobColumns: DataTableColumn<DispatchBoardRow>[] = [
    {
      id: "order",
      header: "Order",
      cell: (job) => {
        const shown = selection.job === job._id;
        return (
          <OrderCell orderId={job.orderId} orderNumber={job.orderNumber} at={job.createdAt}>
            <button
              type="button"
              className="text-xs text-muted-foreground underline hover:text-foreground"
              aria-pressed={shown}
              onClick={() => replaceSelection(shown ? { job: null, rider: null } : { job: job._id, rider: null })}
            >
              {shown ? "Hide on map" : "Show on map"}
            </button>
          </OrderCell>
        );
      },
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
      cell: (job) => {
        const reason = waitingReason(job, reasonContext);
        return (
          <div className="min-w-0 max-w-64 whitespace-normal">
            <div className="flex flex-wrap items-center gap-1">
              <JobStatusBadge status={job.status} />
              {job.priority === "high" ? <Badge variant="secondary">High priority</Badge> : null}
            </div>
            {reason ? (
              <div
                className={cn(
                  "mt-1 text-xs",
                  job.orderCancelled || job.attention
                    ? "font-medium text-red-700 dark:text-red-300"
                    : "text-muted-foreground",
                )}
              >
                {reason}
              </div>
            ) : null}
            {job.attempts > 0 ? (
              <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                Attempt {job.attempts} of {job.attemptLimit}
              </div>
            ) : null}
            {job.orderCancelled && job.riderId ? (
              <div className="mt-1 text-xs font-medium text-red-700 dark:text-red-300">
                Order cancelled: the rider is to bring the parcel back
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "rider",
      header: "Rider",
      cell: (job) =>
        job.riderId ? (
          <div className="flex flex-wrap items-center gap-x-2">
            <Link href={`/admin/riders/${job.riderId}`} className="hover:text-blue-600 hover:underline">
              {job.riderName ?? "Rider"}
            </Link>
            <JobChatButton jobId={job._id} orderNumber={job.orderNumber} />
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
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

  // The step a job waits for comes first; the rest wait in its menu.
  const rowActions = (job: DispatchBoardRow): DataTableAction[] => {
    const disabled = busy !== null;
    if (job.status === "assigned") {
      return [
        {
          id: "take-back",
          label: "Take back",
          disabled,
          onClick: () =>
            void run(
              `unassign:${job._id}`,
              () => apiClient.post(`/api/admin/dispatch/jobs/${job._id}/unassign`),
              "Job taken back.",
              "The job could not be taken back.",
            ),
        },
      ];
    }
    if (job.status !== "unassigned") return [];
    return [
      { id: "assign", label: "Assign", disabled: disabled || !deliveryOn, onClick: () => setHanding({ kind: "assign", job }) },
      ...(mode === "offer"
        ? [
            {
              id: "offer",
              label: "Offer to a rider",
              disabled: disabled || !deliveryOn || Boolean(job.offer),
              onClick: () => setHanding({ kind: "offer", job }),
            },
          ]
        : []),
      ...(!job.attention
        ? [
            {
              id: "flag",
              label: "Flag for attention",
              disabled,
              onClick: () =>
                void run(
                  `escalate:${job._id}`,
                  () => apiClient.post(`/api/admin/dispatch/jobs/${job._id}/escalate`, {}),
                  "Flagged for attention.",
                  "The job could not be flagged.",
                ),
            },
          ]
        : []),
    ];
  };

  const readyColumns: DataTableColumn<ReadyConsignmentRow>[] = [
    {
      id: "order",
      header: "Order",
      cell: (item) => <OrderCell orderId={item.orderId} orderNumber={item.orderNumber} />,
    },
    { id: "consignment", header: "Consignment", cell: (item) => item.subOrderIndex + 1 },
    {
      id: "status",
      header: "Order status",
      cell: (item) => (
        <Badge variant="secondary" className="capitalize">
          {item.status}
        </Badge>
      ),
    },
  ];

  const createAction = (item: ReadyConsignmentRow): DataTableAction[] => [
    {
      id: "create",
      label: "Create job",
      disabled: !deliveryOn || busy !== null,
      onClick: () =>
        void run(
          `create:${item.id}`,
          () => apiClient.post("/api/admin/dispatch/jobs", { orderId: item.orderId, subOrderIndex: item.subOrderIndex }),
          "Delivery job created.",
          "The job could not be created.",
        ),
    },
  ];

  /** Assign or offer a waiting job to the rider picked in the dialog. */
  const handOver = (kind: "assign" | "offer", job: DispatchBoardRow, rider: PickedRider) => {
    setHanding(null);
    void run(
      `${kind}:${job._id}`,
      async () => {
        if (kind === "offer") {
          return apiClient.post(`/api/admin/dispatch/jobs/${job._id}/offer`, { riderId: rider.userId });
        }
        const result = await apiClient.post(`/api/admin/dispatch/jobs/${job._id}/assign`, { riderId: rider.userId });
        for (const warning of assignWarnings(result)) toast.warning(warning);
        return result;
      },
      kind === "offer" ? "Offer sent." : "Job assigned.",
      kind === "offer" ? "The offer could not be sent." : "The job could not be assigned.",
    );
  };

  const bulkActions: DataTableBulkAction<DispatchBoardRow>[] = [
    {
      id: "high",
      label: "High priority",
      icon: <ArrowUp className="h-4 w-4" />,
      variant: "outline",
      disabled: busy !== null,
      onClick: (rows) =>
        void bulk(
          "bulk-high",
          rows.map((job) => job._id),
          (id) => apiClient.post(`/api/admin/dispatch/jobs/${id}/priority`, { priority: "high" }),
          "changed",
        ),
    },
    {
      id: "normal",
      label: "Normal priority",
      icon: <ArrowDown className="h-4 w-4" />,
      variant: "outline",
      disabled: busy !== null,
      onClick: (rows) =>
        void bulk(
          "bulk-normal",
          rows.map((job) => job._id),
          (id) => apiClient.post(`/api/admin/dispatch/jobs/${id}/priority`, { priority: "normal" }),
          "changed",
        ),
    },
    {
      id: "take-back",
      label: "Take back",
      icon: <Undo2 className="h-4 w-4" />,
      variant: "outline",
      disabled: busy !== null || !checkedJobs.some((job) => job.status === "assigned"),
      onClick: (rows) =>
        void bulk(
          "bulk-takeback",
          rows.filter((job) => job.status === "assigned").map((job) => job._id),
          (id) => apiClient.post(`/api/admin/dispatch/jobs/${id}/unassign`),
          "taken back",
        ),
    },
  ];

  // Both kinds of rows share the card: its title and actions, the tabs, the
  // search and the pagination. The filters, sort and checkboxes are the jobs'.
  const shared = {
    isLoading: list.isLoading,
    loadingMode: "rows" as const,
    title: header.title,
    actions: header.actions,
    tabs,
    activeTab: view,
    onTabChange: (id: string) => list.handleTabChange(id === DEFAULT_VIEW ? "all" : id),
    searchable: true,
    searchPlaceholder: "Search by order number",
    searchValue: list.search,
    onSearchChange: list.handleSearchChange,
    toolbarActions: header.toolbarActions,
    toolbarLayout: header.toolbarLayout,
    tabsVariant: header.tabsVariant,
    filtersVariant: header.filtersVariant,
    appearance: header.appearance,
    stackedTopControls: header.stackedTopControls,
    showToolbarSortButton: header.showToolbarSortButton,
    pagination: list.pagination,
    onPageChange: list.handlePageChange,
    onPageSizeChange: list.handlePageSizeChange,
    emptyMessage: EMPTY[view].message,
    emptyDescription: EMPTY[view].description,
  };

  if (view === "ready") {
    return (
      <DataTable
        {...shared}
        data={ready}
        columns={readyColumns}
        keyField="id"
        rowActions={canAssign ? createAction : undefined}
        rowActionsHeader="Action"
        rowActionsVariant="split"
        emptyIcon={<PackagePlus className="h-8 w-8" />}
      />
    );
  }

  return (
    <>
      <DataTable
        {...shared}
        data={list.items}
        columns={jobColumns}
        keyField="_id"
        // The bulk actions change waiting and active jobs; finished ones take none.
        selectable={canAssign && view !== "done"}
        rowActions={canAssign ? rowActions : undefined}
        rowActionsHeader="Action"
        rowActionsVariant="split"
        selectedItems={checkedJobs}
        onSelectionChange={setChecked}
        bulkActions={bulkActions}
        filters={filters}
        filterValues={list.filters}
        onFilterChange={list.handleFilterChange}
        sortColumn={list.sortBy}
        sortDirection={list.sortOrder}
        onSortChange={list.handleSortChange}
        emptyIcon={<Truck className="h-8 w-8" />}
      />
      <HandOverDialog
        key={handing ? `${handing.kind}:${handing.job._id}` : "closed"}
        handing={handing}
        busy={busy !== null}
        onClose={() => setHanding(null)}
        onConfirm={handOver}
      />
    </>
  );
}

/**
 * Who takes a waiting job: the rider search (twenty at a time, for a fleet too
 * large for a list), then Assign, or Send offer for the rider to accept in
 * the Rider app. The server still checks every rule and says why it refuses.
 */
function HandOverDialog(props: {
  handing: { kind: "assign" | "offer"; job: DispatchBoardRow } | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: (kind: "assign" | "offer", job: DispatchBoardRow, rider: PickedRider) => void;
}) {
  const [rider, setRider] = useState<PickedRider | null>(null);
  const { handing } = props;
  const offer = handing?.kind === "offer";
  const order = handing ? `#${handing.job.orderNumber ?? handing.job.orderId.slice(-6)}` : "";
  return (
    <Dialog open={Boolean(handing)} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{offer ? `Offer ${order} to a rider` : `Assign ${order}`}</DialogTitle>
          <DialogDescription>
            {offer
              ? "The rider sees the job in the Rider app and accepts or declines it."
              : "The job goes to the rider at once. A rider off duty sees it when they go on duty."}
          </DialogDescription>
        </DialogHeader>
        <RiderPicker activeOnly value={rider} onChange={setRider} placeholder="Choose a rider" className="w-full justify-start" />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={props.busy || !rider}
            onClick={() => handing && rider && props.onConfirm(handing.kind, handing.job, rider)}
          >
            {offer ? "Send offer" : "Assign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
