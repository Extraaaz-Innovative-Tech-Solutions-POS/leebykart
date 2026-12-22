"use client";

import type { ReactNode } from "react";
import {
  Bike,
  Check,
  Package,
  PackageCheck,
  ReceiptText,
  Truck,
  X,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { ORDER_STATUS } from "@/config/app.config";
import type { ScanEvent } from "@/components/shipping/scan-history";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { cn } from "@/lib/utils";

export type OrderStepKey = "placed" | "processing" | "shipped" | "delivered" | "cancelled";

export interface OrderStep {
  key: OrderStepKey;
  reached: boolean;
  /** When it happened, when the store says. A date ahead is never guessed. */
  at?: string;
}

/** Where a parcel is with the store's own rider (`GET /api/orders/[id]`'s `delivery`). */
export interface RiderDeliveryView {
  step: "ON_THE_WAY" | "ATTEMPT_FAILED" | "DELIVERED" | "RETURNED";
  riderFirstName?: string;
  /** The code to give the rider at the door, while the parcel is out. */
  code?: string;
  attempt?: number;
  attemptLimit?: number;
  pickedUpAt?: string;
  deliveredAt?: string;
}

/** One parcel and the way it went: the order itself, or one seller's part of it. */
export interface StatusParcel {
  key: string;
  /** The seller, on an order several sellers ship. */
  vendorName?: string;
  steps: OrderStep[];
  delivery?: RiderDeliveryView;
}

const FLOW: OrderStepKey[] = ["placed", "processing", "shipped", "delivered"];

const ICONS: Record<OrderStepKey, LucideIcon> = {
  placed: ReceiptText,
  processing: Package,
  shipped: Truck,
  delivered: PackageCheck,
  cancelled: X,
};

/** How far along a status is on `FLOW`; a status the page does not know counts as placed. */
function reachedIndex(status: string): number {
  if (status === ORDER_STATUS.PROCESSING) return 1;
  if (status === ORDER_STATUS.SHIPPED) return 2;
  if (status === ORDER_STATUS.DELIVERED) return 3;
  return 0;
}

export interface StatusDates {
  placedAt: string;
  processingAt?: string;
  shippedAt?: string;
  deliveredAt?: string;
  cancelledAt?: string;
}

/**
 * The steps of one parcel, as the shopper app draws them: placed, processing,
 * shipped and delivered, reached up to its status, or placed then cancelled.
 * A step's time comes from the order's dates, else from the rider's pickup
 * and delivery, else from the courier's scans (the oldest is when it left;
 * once delivered, the newest is the delivery).
 */
export function statusSteps(
  status: string,
  dates: StatusDates,
  events: ScanEvent[] = [],
  delivery?: RiderDeliveryView,
): OrderStep[] {
  if (status === ORDER_STATUS.CANCELLED || status === "refunded") {
    return [
      { key: "placed", reached: true, at: dates.placedAt },
      { key: "cancelled", reached: true, at: dates.cancelledAt },
    ];
  }
  const reached = reachedIndex(status);
  const at: Partial<Record<OrderStepKey, string>> = {
    placed: dates.placedAt,
    processing: dates.processingAt,
    shipped: dates.shippedAt ?? delivery?.pickedUpAt ?? events.at(-1)?.at,
    delivered:
      dates.deliveredAt ?? delivery?.deliveredAt ?? (reached >= 3 ? events[0]?.at : undefined),
  };
  return FLOW.map((key, index) => ({
    key,
    reached: index <= reached,
    at: index <= reached ? at[key] : undefined,
  }));
}


/**
 * The account order page's "Order status" card. Its header says where the
 * order is now, in large type, with when it got there; under it, each
 * parcel's steps run across the card on a wide screen (down it on a phone), a
 * circle per step joined by a line filled up to the step reached: done steps
 * ticked, the current one ringed with its icon, the next ones faint. While the
 * store's rider carries a parcel, a band under its steps says who has it and
 * shows the code to give them. `action` sits in the header: the chat with the
 * rider.
 */
export function OrderStatusTimeline({
  parcels,
  action,
}: {
  parcels: StatusParcel[];
  action?: ReactNode;
}) {
  const tf = useFallbackTranslator(useTranslations());
  const when = useWhen();
  const single = parcels.length === 1 ? parcels[0] : undefined;
  const current = single ? currentStep(single.steps) : undefined;

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b px-5 py-5 sm:px-6">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {tf("orders.statusTimeline.title", "Order status")}
          </p>
          {current ? (
            <>
              <h2
                className={cn(
                  "text-xl font-semibold leading-tight tracking-tight",
                  current.key === "cancelled" && "text-destructive",
                )}
              >
                {tf(`orders.statusTimeline.steps.${current.key}`, DEFAULT_NAMES[current.key])}
              </h2>
              {current.at ? (
                <p className="text-sm text-muted-foreground">{when(current.at)}</p>
              ) : null}
            </>
          ) : null}
        </div>
        {action}
      </div>
      <div className="space-y-10 px-5 py-6 sm:px-6 sm:py-8">
        {parcels.map((parcel) => (
          <div key={parcel.key} className="space-y-6">
            {parcel.vendorName ? (
              <p className="text-sm font-semibold">
                {tf("orders.statusTimeline.parcelFrom", "From {vendor}", {
                  vendor: parcel.vendorName,
                })}
              </p>
            ) : null}
            <Steps steps={parcel.steps} />
            {parcel.delivery ? <RiderDelivery delivery={parcel.delivery} /> : null}
          </div>
        ))}
      </div>
    </Card>
  );
}

/** "Oct 26, 2026, 5:18 PM", in the page's language. */
function useWhen() {
  const locale = useLocale();
  return (at: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(at));
}

/** The furthest step reached: where the parcel is now. */
function currentStep(steps: OrderStep[]): OrderStep | undefined {
  return [...steps].reverse().find((step) => step.reached);
}

type StepState = "done" | "current" | "ahead" | "stopped";

function stateOf(step: OrderStep, current: OrderStep | undefined): StepState {
  if (step.key === "cancelled") return "stopped";
  if (!step.reached) return "ahead";
  // The last step, once reached, is done rather than in progress.
  return step === current && step.key !== "delivered" ? "current" : "done";
}

/** A step's circle: ticked when done, its icon ringed while current, faint ahead. */
function StepDot({ step, state, className }: { step: OrderStep; state: StepState; className?: string }) {
  const Icon = state === "done" ? Check : ICONS[step.key];
  return (
    <span
      className={cn(
        "relative z-10 flex shrink-0 items-center justify-center rounded-full transition-colors",
        state === "done" && "bg-primary text-primary-foreground",
        state === "current" && "bg-primary text-primary-foreground ring-4 ring-primary/15",
        state === "ahead" && "border-2 border-border bg-background text-muted-foreground/60",
        state === "stopped" && "bg-destructive text-white ring-4 ring-destructive/15",
        className,
      )}
    >
      <Icon className="size-[45%]" strokeWidth={state === "done" ? 3 : 2} aria-hidden />
    </span>
  );
}

/** The step's name and time; the words a screen reader hears say whether it is done. */
function StepText({
  step,
  state,
  align,
}: {
  step: OrderStep;
  state: StepState;
  align: "center" | "start";
}) {
  const tf = useFallbackTranslator(useTranslations());
  const when = useWhen();
  return (
    <div className={cn("min-w-0", align === "center" ? "text-center" : "text-start")}>
      <p
        className={cn(
          "text-sm leading-5",
          state === "current" || state === "stopped" ? "font-semibold" : "font-medium",
          state === "ahead" && "text-muted-foreground",
          state === "stopped" && "text-destructive",
        )}
      >
        {tf(`orders.statusTimeline.steps.${step.key}`, DEFAULT_NAMES[step.key])}
        <span className="sr-only">
          {", "}
          {step.reached
            ? tf("orders.statusTimeline.reached", "done")
            : tf("orders.statusTimeline.ahead", "not yet")}
        </span>
      </p>
      {step.at ? (
        <p className="mt-0.5 text-xs leading-4 text-muted-foreground">{when(step.at)}</p>
      ) : null}
    </div>
  );
}

/**
 * The steps across the card from the `md` width (a line from each circle to
 * the next, filled where both are reached), down it below that.
 */
function Steps({ steps }: { steps: OrderStep[] }) {
  const current = currentStep(steps);
  return (
    <>
      <ol
        className="hidden md:grid"
        style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
      >
        {steps.map((step, index) => {
          const state = stateOf(step, current);
          const joined = index > 0 && steps[index - 1]?.reached && step.reached;
          return (
            <li key={step.key} className="relative flex flex-col items-center gap-3 px-2">
              {index > 0 ? (
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-5 -start-1/2 end-1/2 h-0.5 -translate-y-1/2",
                    joined ? "bg-primary" : "bg-border",
                  )}
                />
              ) : null}
              <StepDot step={step} state={state} className="size-10" />
              <StepText step={step} state={state} align="center" />
            </li>
          );
        })}
      </ol>
      <ol className="md:hidden">
        {steps.map((step, index) => {
          const state = stateOf(step, current);
          const last = index === steps.length - 1;
          const joined = step.reached && steps[index + 1]?.reached;
          return (
            <li key={step.key} className="flex gap-4">
              <div className="flex flex-col items-center">
                <StepDot step={step} state={state} className="size-9" />
                {last ? null : (
                  <span
                    aria-hidden
                    className={cn("my-1 w-0.5 flex-1 rounded-full", joined ? "bg-primary" : "bg-border")}
                  />
                )}
              </div>
              <div className={cn("pt-2", !last && "pb-6")}>
                <StepText step={step} state={state} align="start" />
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}

const DEFAULT_NAMES: Record<OrderStepKey, string> = {
  placed: "Order placed",
  processing: "Processing",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

/**
 * The store's rider with the parcel: who has it, in a band of the brand
 * colour, and the code to give them at the door set apart on its right.
 */
function RiderDelivery({ delivery }: { delivery: RiderDeliveryView }) {
  const tf = useFallbackTranslator(useTranslations());
  if (delivery.step !== "ON_THE_WAY" && delivery.step !== "ATTEMPT_FAILED") return null;
  const failed = delivery.step === "ATTEMPT_FAILED";
  const line = failed
    ? tf("orders.statusTimeline.attemptFailed", "The rider couldn't deliver it this time. They will try again.")
    : delivery.riderFirstName
      ? tf("orders.statusTimeline.onTheWayNamed", "{name} is on the way with your parcel.", {
          name: delivery.riderFirstName,
        })
      : tf("orders.statusTimeline.onTheWay", "Your rider is on the way with your parcel.");

  return (
    <div
      className={cn(
        "flex flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5",
        failed
          ? "border-amber-300/70 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-950/20"
          : "border-primary/15 bg-primary/[0.04]",
      )}
    >
      <div className="flex items-center gap-3">
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-full",
            failed
              ? "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
              : "bg-primary/10 text-primary",
          )}
        >
          <Bike className="size-5" aria-hidden />
        </span>
        <p className="text-sm font-medium leading-5">{line}</p>
      </div>
      {delivery.code ? (
        <div className="shrink-0 rounded-lg bg-background px-4 py-2.5 text-center shadow-xs ring-1 ring-border sm:min-w-44">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {tf("orders.statusTimeline.code", "Delivery code")}
          </p>
          <p className="font-mono text-2xl font-semibold tracking-[0.3em]" dir="ltr">
            {delivery.code}
          </p>
          <p className="text-xs text-muted-foreground">
            {tf("orders.statusTimeline.codeHint", "Give it to the rider at the door.")}
          </p>
        </div>
      ) : null}
    </div>
  );
}
