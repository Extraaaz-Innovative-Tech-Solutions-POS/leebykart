"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "@/hooks/use-locale-navigation";
import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  Printer,
  RefreshCw,
  Truck,
  Undo2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/toast-notification";
import { apiClient } from "@/lib/api/client";
import { formatCurrency } from "@/lib/intl/money";
import {
  booksConsignment,
  cancelsOnlyHere,
  openConsignments,
  type BookableConsignment,
} from "./consignment-booking";
import {
  downloadBlob,
  fetchLabelBlob,
  printLabelBlob,
} from "./carrier-label-actions";
import {
  trackingPageUrl,
  type CourierTrackingLink,
} from "@/lib/shipping/tracking-urls";
import { ScanHistory, type ScanEvent } from "./scan-history";
import { isInternalLabel, useOrderPrint } from "@/components/invoice-templates/print";
import {
  SendToCourierDialog,
  type CourierPackagePreset,
} from "./send-to-courier-dialog";

interface ShipmentRow {
  _id: string;
  /** Which consignment this parcel belongs to; absent on legacy manual rows. */
  subOrderId?: string;
  carrier: string;
  service?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  status: string;
  source: "manual" | "carrier_api";
  provider?: string;
  providerMode?: "test" | "live";
  /** Present once a booking has created anything provider-side, bought or not. */
  providerOrderId?: string;
  providerTransactionId?: string;
  rate?: { amount: number; currency: string; carrierName?: string };
  lastSyncedAt?: string;
  exception?: { code: string; message: string };
  /**
   * The courier's own scans.
   *
   * Already on the wire — the list query returns the whole document — and
   * simply dropped on the floor here, so whoever fielded "where is my parcel?"
   * could see less about it than the customer asking.
   */
  events?: ScanEvent[];
  // `startedAt` is what separates a purchase in flight from one whose worker
  // died; it arrives as a JSON string over the wire.
  purchase?: { state: string; startedAt?: string; lastError?: string };
  label?: { source: "internal" | "carrier" };
}

/** The last auto-ship decision for a consignment with no active label yet. */
interface AutoShipDecision {
  checkedAt: string;
  eligible: boolean;
  reason?: string;
  provider?: string;
}

interface ShipmentsResponse {
  shipments: ShipmentRow[];
  /** One entry per seller's part of the order, as the server describes them. */
  consignments?: BookableConsignment[];
  /** Keyed by consignment id; absent once that consignment has a real label. */
  autoShip?: Record<string, AutoShipDecision>;
  carriersEnabled: boolean;
  /** Whether a provider is actually configured, not just the master switch. */
  carriersConnected?: boolean;
  packages: CourierPackagePreset[];
  storeCurrency?: string;
  courierTrackingLinks?: CourierTrackingLink[];
  /** Present while shipping waits on an undeliverable address. */
  addressHold?: { state: "open"; message?: string };
  /**
   * Store staff only: each parcel out for delivery that could come back
   * undelivered, by consignment id — what calling it off refunds and whether
   * its return shipping may be kept (lib/orders/return-to-sender.ts).
   */
  returnToSender?: Record<string, ReturnToSenderOption>;
  /** The order's currency, for the figures above. */
  currency?: string;
}

interface ReturnToSenderOption {
  resolvable: boolean;
  reportedAt?: string;
  carrierStatus?: string;
  refundable: number;
  returnShipping: number;
  mayKeep: boolean;
  keepByDefault: boolean;
  /** What its courier was to collect at the door; 0 for a parcel with no cash to collect. */
  doorDue: number;
}

type ReturnOutcome = "reship" | "cancel" | "partial";

/** One row of the carrier work queue — a draft, a purchase, a void, a tracking poll. */
interface ShipmentJobRow {
  _id: string;
  kind: "auto_ship" | "purchase_label" | "void_label" | "sync_tracking";
  status: "pending" | "processing" | "done" | "failed";
  provider?: string;
  attempts: number;
  nextAttemptAt: string;
  lastError?: string | null;
  deadLetteredAt?: string | null;
  result?: { skipped?: string } | null;
}

const AUTO_SHIP_REASON_LABELS: Record<string, string> = {
  carriers_disabled: "Carriers are turned off",
  automation_disabled: "Automatic shipping is turned off",
  sub_order_not_processing: "Waiting for the order to be processing",
  not_paid: "Not paid yet",
  digital_only: "Nothing physical to ship",
  pickup: "The customer is picking this up",
  nothing_shippable: "Nothing shippable on this consignment",
  below_min_value: "Below automation's minimum order value",
  above_max_value: "Above automation's maximum order value",
  country_not_allowed: "Shipping country isn't allowed by the automation rules",
  already_shipped: "Already shipped, or a purchase is already in flight",
  address_hold: "The address is on hold",
  cancelled: "The order or consignment was cancelled",
  above_max_label_cost: "The cheapest rate was over automation's cost limit",
  partial_cod_unsupported: "Part was paid online, and no connected carrier collects only the balance",
};

const JOB_KIND_LABELS: Record<ShipmentJobRow["kind"], string> = {
  auto_ship: "Automatic shipping",
  purchase_label: "Buy label",
  void_label: "Cancel label",
  sync_tracking: "Tracking update",
};

/** A parcel the courier brought back — undeliverable, refused, unclaimed. */
function isReturnedToSender(shipment: { exception?: { code: string } }): boolean {
  return shipment.exception?.code === "returned";
}

/**
 * Whether this row has a label worth printing.
 *
 * A hand-entered parcel always does — its label is generated. A carrier parcel
 * only once one is bought and while it is live: a rate-shopped draft has none,
 * and a voided one's was cancelled by the carrier. The server refuses both too;
 * hiding the buttons is what stops a merchant being offered them at all.
 */
function hasPrintableLabel(shipment: ShipmentRow): boolean {
  if (!shipment.provider) return true;
  return (
    shipment.purchase?.state === "purchased" && shipment.status !== "cancelled"
  );
}

const STATUS_TONE: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  label_ready: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  shipped: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  in_transit: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  delivered: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  cancelled: "bg-destructive/10 text-destructive",
};

/**
 * Every parcel on an order, with the carrier actions that apply to it.
 *
 * Shared by the admin and vendor order screens — the vendor's copy is scoped
 * server-side to its own sub-order, so the component itself needs no notion of
 * who is looking.
 */
export function OrderShipmentsCard(props: {
  apiBase: "/api/admin" | "/api/vendor";
  orderId: string;
  orderNumber: string;
  subOrderId?: string;
  /** Hides every mutating action (cancelled orders, read-only staff). */
  readOnly?: boolean;
  /**
   * May call off a returned parcel, which refunds what the customer paid for
   * it — the same refund authority the order's own refunds need.
   */
  canRefund?: boolean;
  /** Suppresses the card entirely for pickup and digital-only orders. */
  hidden?: boolean;
  onChanged?: () => void;
}) {
  const t = useTranslations();
  const tSafe = (key: string, fallback: string) => {
    try {
      const value = t(key);
      return typeof value === "string" && value !== key ? value : fallback;
    } catch {
      return fallback;
    }
  };

  const [data, setData] = useState<ShipmentsResponse | null>(null);
  const [jobs, setJobs] = useState<ShipmentJobRow[] | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [courierOpen, setCourierOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<ShipmentRow | null>(null);
  // Invoice templates (Phase 6, D-09): with a sticker default, an internal
  // label's Print draws the sticker; carrier labels always print as issued.
  const templatePrint = useOrderPrint({ base: props.apiBase, orderId: props.orderId });
  const printsSticker = (shipment: ShipmentRow) => templatePrint.stickerLabel !== null && isInternalLabel(shipment);

  const load = useCallback(
    () =>
      apiClient
        .get<ShipmentsResponse>(
          `${props.apiBase}/orders/${props.orderId}/shipments`,
        )
        .then((result) => setData(result))
        .catch(() => {
          // A failure here must not take the whole order screen down; the
          // panel simply stays empty.
          setData(null);
        }),
    [props.apiBase, props.orderId],
  );

  // A separate, best-effort fetch: the queue view is diagnostic, so an order
  // with the carrier work queue unreachable still shows its shipments.
  const loadJobs = useCallback(
    () =>
      apiClient
        .get<{ jobs: ShipmentJobRow[] }>(
          `${props.apiBase}/orders/${props.orderId}/shipments/jobs`,
        )
        .then((result) => setJobs(result.jobs || []))
        .catch(() => setJobs(null)),
    [props.apiBase, props.orderId],
  );

  useEffect(() => {
    if (props.hidden) return;
    void load();
    void loadJobs();
  }, [load, loadJobs, props.hidden]);

  const router = useRouter();
  // A parcel back from a courier being sent again or called off.
  const [returnTarget, setReturnTarget] = useState<{
    shipment: ShipmentRow;
    option: ReturnToSenderOption;
    outcome: ReturnOutcome;
  } | null>(null);
  const [returnReason, setReturnReason] = useState("");
  const [keepReturnShipping, setKeepReturnShipping] = useState(false);
  // Partly delivered: the cash the courier says it collected, as typed.
  const [partialCollected, setPartialCollected] = useState("");

  // The order page around this card is server-rendered, and an address hold a
  // refused label just placed shows in its banner — so it is refreshed too.
  const refresh = useCallback(async () => {
    await Promise.all([load(), loadJobs()]);
    props.onChanged?.();
    router.refresh();
  }, [load, loadJobs, props, router]);

  const withLabel = async (
    shipment: ShipmentRow,
    action: (blob: Blob) => void | Promise<void>,
  ) => {
    setBusyId(shipment._id);
    try {
      const blob = await fetchLabelBlob(
        `${props.apiBase}/orders/${props.orderId}/shipments/${shipment._id}/label`,
      );
      await action(blob);
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : tSafe(
              "admin.orderDetails.shippingLabelFailed",
              "Could not download the label",
            ),
      );
    } finally {
      setBusyId(null);
    }
  };

  const refreshTracking = async (shipment: ShipmentRow) => {
    setBusyId(shipment._id);
    try {
      await apiClient.post(
        `${props.apiBase}/orders/${props.orderId}/shipments/${shipment._id}/refresh-tracking`,
      );
      await refresh();
      toast.success(
        tSafe("admin.orderDetails.courier.trackingRefreshed", "Tracking updated"),
      );
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : tSafe(
              "admin.orderDetails.courier.trackingFailed",
              "Could not refresh tracking",
            ),
      );
    } finally {
      setBusyId(null);
    }
  };

  const voidLabel = async (shipment: ShipmentRow) => {
    setBusyId(shipment._id);
    try {
      const result = await apiClient.request<{ refunded: boolean }>(
        "POST",
        `${props.apiBase}/orders/${props.orderId}/shipments/${shipment._id}/void`,
      );
      await refresh();
      toast.success(result.message || "Shipping label cancelled");
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : tSafe("admin.orderDetails.courier.voidFailed", "Could not cancel the label"),
      );
    } finally {
      setBusyId(null);
      setVoidTarget(null);
    }
  };

  const retryJob = async (job: ShipmentJobRow) => {
    setRetryingJobId(job._id);
    try {
      await apiClient.post(
        `${props.apiBase}/orders/${props.orderId}/shipments/jobs/${job._id}/retry`,
      );
      await refresh();
      toast.success(tSafe("admin.orderDetails.courier.jobRetried", "Retried"));
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : tSafe("admin.orderDetails.courier.jobRetryFailed", "Could not retry this job"),
      );
    } finally {
      setRetryingJobId(null);
    }
  };

  const holdForNewAddress = async (shipment: ShipmentRow) => {
    setBusyId(shipment._id);
    try {
      await apiClient.post(`${props.apiBase}/orders/${props.orderId}/address-hold`, {
        action: "hold",
        message: "The courier returned the parcel as undeliverable",
      });
      toast.success(
        tSafe("admin.orderDetails.courier.heldForAddress", "Order put on hold — the customer was asked for a new address"),
      );
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : tSafe("admin.orderDetails.courier.holdFailed", "Could not put the order on hold"),
      );
    } finally {
      setBusyId(null);
    }
  };

  const resolveReturn = async () => {
    const target = returnTarget;
    if (!target?.shipment.subOrderId) return;
    const reason = returnReason.trim();
    if (reason.length < 3) {
      toast.error(tSafe("admin.orderDetails.courier.returnReasonRequired", "Say what happened to the parcel"));
      return;
    }
    const collected = Number(partialCollected);
    if (
      target.outcome === "partial" &&
      (partialCollected.trim() === "" ||
        !Number.isFinite(collected) ||
        collected < 0 ||
        collected >= target.option.doorDue)
    ) {
      toast.error(
        tSafe(
          "admin.orderDetails.courier.partialCollectedInvalid",
          "Enter the cash the courier collected — less than what it was to collect.",
        ),
      );
      return;
    }
    setBusyId(target.shipment._id);
    try {
      const result = await apiClient.post<{
        refund?: { refunded: boolean; amount?: number; reason?: string };
        kept?: number;
        uncollected?: number;
      }>(
        `/api/admin/orders/${props.orderId}/consignments/${target.shipment.subOrderId}/return-to-sender`,
        {
          outcome: target.outcome,
          reason,
          ...(target.outcome === "cancel" && target.option.mayKeep
            ? { keepReturnShipping }
            : {}),
          ...(target.outcome === "partial" ? { collected } : {}),
        },
      );
      const currency = data?.currency || "USD";
      if (target.outcome === "partial") {
        toast.success(
          `${tSafe("admin.orderDetails.courier.partialRecorded", "Recorded as partly delivered. Not collected, taken off the sale:")} ${formatCurrency(result?.uncollected ?? target.option.doorDue - collected, currency)}`,
        );
      } else if (target.outcome === "reship") {
        toast.success(tSafe("admin.orderDetails.courier.returnReshipped", "The parcel is back to processing — book it again."));
      } else if (result?.refund?.refunded && result.refund.amount) {
        toast.success(
          `${tSafe("admin.orderDetails.courier.returnCancelledRefunded", "Parcel called off, stock returned, refund sent:")} ${formatCurrency(result.refund.amount, currency)}`,
        );
      } else if (result?.refund && !result.refund.refunded && result.refund.reason) {
        toast.warning(
          `${tSafe("admin.orderDetails.courier.returnCancelledNoRefund", "Parcel called off and stock returned. No refund went out:")} ${result.refund.reason}`,
        );
      } else {
        toast.success(tSafe("admin.orderDetails.courier.returnCancelled", "Parcel called off and stock returned."));
      }
      setReturnTarget(null);
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : tSafe("admin.orderDetails.courier.returnFailed", "Could not record the returned parcel"),
      );
    } finally {
      setBusyId(null);
    }
  };

  const openReturn = (
    shipment: ShipmentRow,
    option: ReturnToSenderOption,
    outcome: ReturnOutcome,
  ) => {
    setReturnReason(option.carrierStatus || "");
    setKeepReturnShipping(option.mayKeep && option.keepByDefault);
    setPartialCollected("");
    setReturnTarget({ shipment, option, outcome });
  };


  if (props.hidden) return null;

  const shipments = data?.shipments || [];
  const sendable = openConsignments({
    consignments: data?.consignments || [],
    shipments,
  });

  const addressHoldOpen = data?.addressHold?.state === "open";
  const canSendToCourier =
    !addressHoldOpen &&
    Boolean(data?.carriersEnabled) &&
    // The master switch is not a connected carrier. Without this the button sat
    // on every order of a store that had turned carriers on and configured
    // neither provider, and said so only after the parcel form was filled in.
    data?.carriersConnected !== false &&
    !props.readOnly &&
    sendable.length > 0;

  // A stuck job or a "why didn't this ship?" reason is itself something to
  // show, even on a consignment with no shipment and no courier button yet —
  // otherwise the one order a merchant most needs this card for is exactly
  // the one it stays silent on.
  const hasQueueActivity =
    Boolean(data?.autoShip && Object.keys(data.autoShip).length > 0) ||
    (jobs || []).some((job) => job.status !== "done");

  // Nothing to show and nothing to do — stay out of the way rather than
  // rendering an empty card on every order.
  if (shipments.length === 0 && !canSendToCourier && !hasQueueActivity) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="text-base">
          {tSafe("admin.orderDetails.courier.shipments", "Shipments")}
        </CardTitle>
        {canSendToCourier ? (
          <Button size="sm" onClick={() => setCourierOpen(true)}>
            <Truck className="h-4 w-4" />
            {tSafe("admin.orderDetails.courier.sendToCourier", "Send to courier")}
          </Button>
        ) : addressHoldOpen && !props.readOnly ? (
          <span className="text-xs text-amber-700 dark:text-amber-400">
            {tSafe(
              "admin.orderDetails.courier.waitingForAddress",
              "Waiting for a deliverable address",
            )}
          </span>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-3">
        {Object.keys(data?.autoShip || {}).length > 0 ? (
          <div className="space-y-2 rounded-lg border border-dashed p-3">
            <p className="text-xs font-medium text-muted-foreground">
              {tSafe("admin.orderDetails.courier.autoShip.title", "Automatic shipping")}
            </p>
            {(data?.consignments || [])
              .filter((consignment) => data?.autoShip?.[consignment.id])
              .map((consignment) => {
                const decision = data!.autoShip![consignment.id];
                const reasonLabel = decision.reason
                  ? tSafe(
                      `admin.orderDetails.courier.autoShip.reasons.${decision.reason}`,
                      AUTO_SHIP_REASON_LABELS[decision.reason] || decision.reason,
                    )
                  : null;
                return (
                  <div
                    key={consignment.id}
                    className="flex flex-wrap items-center gap-2 text-xs"
                  >
                    {(data?.consignments?.length || 0) > 1 ? (
                      <span className="font-medium">{consignment.label}</span>
                    ) : null}
                    {decision.eligible ? (
                      <Badge
                        variant="secondary"
                        className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      >
                        {tSafe(
                          "admin.orderDetails.courier.autoShip.eligible",
                          "Will ship automatically",
                        )}
                        {decision.provider ? ` · ${decision.provider}` : ""}
                      </Badge>
                    ) : (
                      <Badge
                        variant="secondary"
                        className="bg-amber-500/10 text-amber-700 dark:text-amber-400"
                      >
                        {reasonLabel ||
                          tSafe("admin.orderDetails.courier.autoShip.skipped", "Skipped")}
                      </Badge>
                    )}
                    <span className="text-muted-foreground">
                      {tSafe("admin.orderDetails.courier.autoShip.checkedAt", "Checked")}{" "}
                      {new Date(decision.checkedAt).toLocaleString()}
                    </span>
                  </div>
                );
              })}
          </div>
        ) : null}

        {shipments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {tSafe(
              "admin.orderDetails.courier.noShipments",
              "No shipments yet.",
            )}
          </p>
        ) : null}

        {shipments.map((shipment) => {
          // A carrier-booked parcel brings its own page; a hand-entered one
          // gets the same resolved link the customer's screens show, so both
          // sides of a support call are looking at the same thing.
          const trackingHref =
            shipment.trackingUrl ||
            trackingPageUrl({
              carrier: shipment.rate?.carrierName || shipment.carrier,
              trackingNumber: shipment.trackingNumber,
              links: data?.courierTrackingLinks,
            });

          return (
            <div key={shipment._id} className="rounded-lg border p-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">
                  {shipment.rate?.carrierName || shipment.carrier}
                </span>
                {shipment.service ? (
                  <span className="text-xs text-muted-foreground">
                    {shipment.service}
                  </span>
                ) : null}
                <Badge
                  variant="secondary"
                  className={STATUS_TONE[shipment.status] || ""}
                >
                  {shipment.status.replace(/_/g, " ")}
                </Badge>
                {/* A test label looks identical to a real one everywhere else,
                    so it is called out here rather than discovered at the depot. */}
                {shipment.providerMode === "test" ? (
                  <Badge variant="outline" className="text-amber-600 dark:text-amber-400">
                    TEST
                  </Badge>
                ) : null}
                {shipment.rate ? (
                  <span className="ml-auto text-sm font-semibold">
                    {formatCurrency(shipment.rate.amount, shipment.rate.currency)}
                  </span>
                ) : null}
              </div>

              {shipment.trackingNumber ? (
                <p className="font-mono text-xs">
                  {trackingHref ? (
                    <a
                      href={trackingHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 hover:underline"
                    >
                      {shipment.trackingNumber}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    shipment.trackingNumber
                  )}
                </p>
              ) : null}

              {(() => {
                if (props.apiBase !== "/api/admin" || props.readOnly) return null;
                const option = shipment.subOrderId
                  ? data?.returnToSender?.[shipment.subOrderId]
                  : undefined;
                const reported = isReturnedToSender(shipment) || Boolean(option?.reportedAt);
                if (!option?.resolvable) {
                  // Dealt with already, or never out for delivery: only the
                  // courier's word is left to show.
                  return reported ? (
                    <Badge variant="secondary" className="gap-1 bg-destructive/10 text-destructive">
                      <Undo2 className="h-3 w-3" aria-hidden />
                      {tSafe("admin.orderDetails.courier.returned", "Returned to sender")}
                    </Badge>
                  ) : null;
                }
                if (!reported) {
                  // Out for delivery with no word of a return: staff who hear
                  // it first (the courier's panel, a phone call) record it here.
                  return (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-muted-foreground"
                      disabled={busyId === shipment._id}
                      onClick={() => openReturn(shipment, option, "reship")}
                    >
                      <Undo2 className="mr-1 h-3 w-3" aria-hidden />
                      {tSafe("admin.orderDetails.courier.cameBack", "Came back undelivered?")}
                    </Button>
                  );
                }
                return (
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="gap-1 bg-destructive/10 text-destructive">
                      <Undo2 className="h-3 w-3" aria-hidden />
                      {tSafe("admin.orderDetails.courier.returned", "Returned to sender")}
                    </Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === shipment._id}
                      onClick={() => openReturn(shipment, option, "reship")}
                    >
                      {tSafe("admin.orderDetails.courier.reship", "Ship again")}
                    </Button>
                    {props.canRefund ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive"
                        disabled={busyId === shipment._id}
                        onClick={() => openReturn(shipment, option, "cancel")}
                      >
                        {tSafe("admin.orderDetails.courier.cancelReturned", "Cancel parcel")}
                      </Button>
                    ) : null}
                    {!addressHoldOpen ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === shipment._id}
                        onClick={() => void holdForNewAddress(shipment)}
                      >
                        {tSafe("admin.orderDetails.courier.holdForAddress", "Hold for a new address")}
                      </Button>
                    ) : null}
                  </div>
                );
              })()}

              {shipment.exception ? (
                <p className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  {shipment.exception.message}
                </p>
              ) : null}

              {shipment.purchase?.state === "failed" && shipment.purchase.lastError ? (
                <p className="flex items-start gap-2 text-xs text-destructive">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  {shipment.purchase.lastError}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2 pt-1">
                {hasPrintableLabel(shipment) ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === shipment._id}
                      onClick={() =>
                        void withLabel(shipment, (blob) =>
                          downloadBlob(blob, `shipping-label-${props.orderNumber}.pdf`),
                        )
                      }
                    >
                      {busyId === shipment._id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : null}
                      {tSafe("admin.orderDetails.shippingLabelDownload", "Download")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === shipment._id || templatePrint.busy !== null}
                      onClick={() =>
                        void (printsSticker(shipment)
                          ? templatePrint
                              .printSticker({ consignmentId: shipment.subOrderId })
                              .then((printed) => (printed ? undefined : withLabel(shipment, printLabelBlob)))
                          : withLabel(shipment, printLabelBlob))
                      }
                    >
                      <Printer className="h-4 w-4" />
                      {printsSticker(shipment)
                        ? templatePrint.stickerLabel
                        : tSafe("admin.orderDetails.printThermalLabel", "Print")}
                    </Button>
                  </>
                ) : null}

                {shipment.provider && shipment.trackingNumber ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyId === shipment._id}
                    onClick={() => void refreshTracking(shipment)}
                  >
                    <RefreshCw className="h-4 w-4" />
                    {tSafe(
                      "admin.orderDetails.courier.refreshTracking",
                      "Refresh tracking",
                    )}
                  </Button>
                ) : null}

                {/* Also offered for a *failed* purchase that got far enough to
                    create something: a Shiprocket booking can leave a real
                    consignment behind after the AWB step fails, and this is the
                    only way to cancel it from here. */}
                {shipment.provider &&
                !props.readOnly &&
                shipment.status !== "delivered" &&
                shipment.status !== "cancelled" &&
                (shipment.purchase?.state === "purchased" ||
                  (shipment.purchase?.state === "failed" &&
                    Boolean(
                      shipment.providerOrderId ||
                        shipment.providerTransactionId ||
                        shipment.trackingNumber,
                    ))) ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    disabled={busyId === shipment._id}
                    onClick={() => setVoidTarget(shipment)}
                  >
                    <XCircle className="h-4 w-4" />
                    {booksConsignment(shipment.provider)
                      ? tSafe(
                          "admin.orderDetails.courier.voidConsignment",
                          "Cancel consignment",
                        )
                      : tSafe("admin.orderDetails.courier.void", "Cancel label")}
                  </Button>
                ) : null}
              </div>

              <ScanHistory events={shipment.events} />
            </div>
          );
        })}

        {(jobs || []).filter((job) => job.status !== "done").length > 0 ? (
          <div className="space-y-2 rounded-lg border border-dashed p-3">
            <p className="text-xs font-medium text-muted-foreground">
              {tSafe("admin.orderDetails.courier.queue.title", "Carrier queue")}
            </p>
            {(jobs || [])
              .filter((job) => job.status !== "done")
              .map((job) => {
                const deadLettered = Boolean(job.deadLetteredAt);
                return (
                  <div key={job._id} className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-medium">
                      {JOB_KIND_LABELS[job.kind] || job.kind}
                    </span>
                    <Badge
                      variant="secondary"
                      className={
                        job.status === "processing"
                          ? "bg-blue-500/10 text-blue-600 dark:text-blue-400"
                          : job.status === "failed"
                            ? "bg-destructive/10 text-destructive"
                            : "bg-muted text-muted-foreground"
                      }
                    >
                      {job.status === "processing"
                        ? tSafe("admin.orderDetails.courier.queue.running", "Running")
                        : job.status === "failed"
                          ? deadLettered
                            ? tSafe(
                                "admin.orderDetails.courier.queue.stuck",
                                "Needs attention",
                              )
                            : tSafe("admin.orderDetails.courier.queue.retrying", "Retrying")
                          : tSafe("admin.orderDetails.courier.queue.queued", "Queued")}
                    </Badge>
                    {job.lastError ? (
                      <span className="text-muted-foreground">{job.lastError}</span>
                    ) : null}
                    {!props.readOnly && job.status === "failed" ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs"
                        disabled={retryingJobId === job._id}
                        onClick={() => void retryJob(job)}
                      >
                        {retryingJobId === job._id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : null}
                        {tSafe("admin.orderDetails.courier.queue.retryNow", "Retry now")}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
          </div>
        ) : null}
      </CardContent>

      <SendToCourierDialog
        open={courierOpen}
        onOpenChange={setCourierOpen}
        addressHoldOpen={addressHoldOpen}
        onFailed={() => void refresh()}
        apiBase={props.apiBase}
        orderId={props.orderId}
        orderNumber={props.orderNumber}
        subOrderId={props.subOrderId}
        consignments={sendable}
        packages={data?.packages || []}
        storeCurrency={data?.storeCurrency}
        onPurchased={() => void refresh()}
      />

      <AlertDialog
        open={Boolean(returnTarget)}
        onOpenChange={(open) => !open && setReturnTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {returnTarget?.outcome === "partial"
                ? tSafe("admin.orderDetails.courier.partialTitle", "Record a partial delivery?")
                : returnTarget?.outcome === "cancel"
                  ? tSafe("admin.orderDetails.courier.cancelReturnedTitle", "Cancel the returned parcel?")
                  : tSafe("admin.orderDetails.courier.reshipTitle", "Send the returned parcel again?")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {returnTarget?.outcome === "partial"
                ? tSafe(
                    "admin.orderDetails.courier.partialBody",
                    "The customer kept part of the parcel and paid the courier for that part. The parcel is marked delivered, and what the courier did not collect comes off the sale — no money is sent. Put back in stock whatever came back.",
                  )
                : returnTarget?.outcome === "cancel"
                ? tSafe(
                    "admin.orderDetails.courier.cancelReturnedBody",
                    "The parcel is back in the store: its items go back in stock, this part of the order is cancelled, and what the customer paid for it is refunded.",
                  )
                : tSafe(
                    "admin.orderDetails.courier.reshipBody",
                    "The parcel goes back to processing, ready to be booked with a courier or a rider again. Its first delivery cost stays as it is.",
                  )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {returnTarget ? (() => {
            const { option, outcome } = returnTarget;
            const currency = data?.currency || "USD";
            const canKeep = option.mayKeep && option.returnShipping > 0;
            const kept = outcome === "cancel" && canKeep && keepReturnShipping
              ? Math.min(option.returnShipping, option.refundable)
              : 0;
            return (
              <div className="space-y-3 text-sm">
                {props.canRefund ? (
                  <div className="inline-flex flex-wrap rounded-md border p-0.5" role="radiogroup">
                    {(option.doorDue > 0
                      ? (["reship", "cancel", "partial"] as const)
                      : (["reship", "cancel"] as const)
                    ).map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        role="radio"
                        aria-checked={outcome === choice}
                        onClick={() => setReturnTarget({ ...returnTarget, outcome: choice })}
                        className={`rounded px-3 py-1 text-xs font-medium ${
                          outcome === choice
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {choice === "reship"
                          ? tSafe("admin.orderDetails.courier.reship", "Ship again")
                          : choice === "partial"
                            ? tSafe("admin.orderDetails.courier.partial", "Partly delivered")
                            : tSafe("admin.orderDetails.courier.cancelReturned", "Cancel parcel")}
                      </button>
                    ))}
                  </div>
                ) : null}
                {outcome === "cancel" ? (
                  <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
                    <dt className="text-muted-foreground">
                      {tSafe("admin.orderDetails.courier.returnPaidForParcel", "Paid for this parcel")}
                    </dt>
                    <dd className="text-right">{formatCurrency(option.refundable, currency)}</dd>
                    {canKeep ? (
                      <>
                        <dt className="text-muted-foreground">
                          {tSafe("admin.orderDetails.courier.returnShippingKept", "Return shipping kept")}
                        </dt>
                        <dd className="text-right">{kept > 0 ? `−${formatCurrency(kept, currency)}` : "—"}</dd>
                      </>
                    ) : null}
                    <dt className="font-medium">{tSafe("admin.orderDetails.courier.refundTotal", "Refund")}</dt>
                    <dd className="text-right font-medium">
                      {formatCurrency(Math.max(0, option.refundable - kept), currency)}
                    </dd>
                  </dl>
                ) : null}
                {outcome === "partial" ? (() => {
                  const typed = Number(partialCollected);
                  const valid =
                    partialCollected.trim() !== "" && Number.isFinite(typed) && typed >= 0 && typed < option.doorDue;
                  return (
                    <div className="space-y-2">
                      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
                        <dt className="text-muted-foreground">
                          {tSafe("admin.orderDetails.courier.partialDue", "The courier was to collect")}
                        </dt>
                        <dd className="text-right">{formatCurrency(option.doorDue, currency)}</dd>
                        <dt className="font-medium">
                          {tSafe("admin.orderDetails.courier.partialUncollected", "Not collected, off the sale")}
                        </dt>
                        <dd className="text-right font-medium">
                          {valid ? formatCurrency(option.doorDue - typed, currency) : "—"}
                        </dd>
                      </dl>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium">
                          {tSafe("admin.orderDetails.courier.partialCollected", "Cash the courier collected")}
                        </span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                          value={partialCollected}
                          onChange={(event) => setPartialCollected(event.target.value)}
                        />
                      </label>
                    </div>
                  );
                })() : null}
                {outcome === "cancel" && canKeep ? (
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={keepReturnShipping}
                      onChange={(event) => setKeepReturnShipping(event.target.checked)}
                    />
                    <span>{tSafe("admin.orderDetails.courier.keepReturnShipping", "Keep the return shipping")}</span>
                  </label>
                ) : null}
                <label className="block space-y-1">
                  <span className="text-xs font-medium">
                    {tSafe("admin.orderDetails.courier.returnReason", "What happened")}
                  </span>
                  <textarea
                    className="min-h-[72px] w-full rounded-md border bg-background px-3 py-2 text-sm"
                    value={returnReason}
                    maxLength={500}
                    onChange={(event) => setReturnReason(event.target.value)}
                    placeholder={tSafe(
                      "admin.orderDetails.courier.returnReasonPlaceholder",
                      "Refused at the door, nobody home, wrong address…",
                    )}
                  />
                </label>
              </div>
            );
          })() : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{tSafe("admin.orderDetails.keepOrder", "Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={Boolean(returnTarget && busyId === returnTarget.shipment._id)}
              onClick={(event) => {
                event.preventDefault();
                void resolveReturn();
              }}
            >
              {returnTarget?.outcome === "partial"
                ? tSafe("admin.orderDetails.courier.partialConfirm", "Record partial delivery")
                : returnTarget?.outcome === "cancel"
                  ? tSafe("admin.orderDetails.courier.cancelReturnedConfirm", "Cancel parcel and refund")
                  : tSafe("admin.orderDetails.courier.reshipConfirm", "Ship again")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(voidTarget)}
        onOpenChange={(open) => !open && setVoidTarget(null)}
      >
        {/* A courier with no cancel API is only cancelled here; the dialog has
            to say that before the click, not after it. */}
        {cancelsOnlyHere(voidTarget?.provider) ? (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {tSafe(
                  "admin.orderDetails.courier.voidConsignmentTitle",
                  "Cancel this consignment?",
                )}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {tSafe(
                  "admin.orderDetails.courier.voidConsignmentConfirm",
                  "Lee by Kart stops tracking it, and its cost comes off the books if the courier has not collected it yet. The courier has no API to cancel it, so cancel it in the courier's own panel too.",
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                {tSafe(
                  "admin.orderDetails.courier.keepConsignment",
                  "Keep consignment",
                )}
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={() => voidTarget && void voidLabel(voidTarget)}
              >
                {tSafe(
                  "admin.orderDetails.courier.voidConsignmentAction",
                  "Yes, cancel consignment",
                )}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        ) : (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {tSafe("admin.orderDetails.courier.voidTitle", "Cancel this shipping label?")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {tSafe(
                  "admin.orderDetails.courier.voidConfirm",
                  "The label will stop working and can't be used to ship. Whether the label cost is refunded depends on the carrier.",
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                {tSafe("admin.orderDetails.courier.keepLabel", "Keep label")}
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={() => voidTarget && void voidLabel(voidTarget)}
              >
                {tSafe("admin.orderDetails.courier.voidAction", "Yes, cancel label")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </Card>
  );
}
