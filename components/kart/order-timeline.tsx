import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

const STEPS = [
  { key: "received", label: "Ordered" },
  { key: "allocated", label: "Packed" },
  { key: "shipped", label: "Shipped" },
  { key: "delivered", label: "Delivered" },
] as const;

const STEP_INDEX: Record<string, number> = {
  received: 0,
  allocated: 1,
  shipped: 2,
  ndr: 2,
  rto_in_transit: 2,
  rto_delivered: 2,
  delivered: 3,
  refunded: 3,
  cancelled: 0,
};

export type OrderMood = "progress" | "done" | "attention" | "problem" | "stopped";

/** How an order status should feel: moving, finished, needs a look, gone wrong, or stopped. */
export function orderMood(status: string): OrderMood {
  if (status === "delivered") return "done";
  if (status === "ndr") return "attention";
  if (status === "rto_in_transit" || status === "rto_delivered") return "problem";
  if (status === "cancelled" || status === "refunded") return "stopped";
  return "progress";
}

export const ORDER_STATUS_LABEL: Record<string, string> = {
  received: "New order",
  allocated: "Being packed",
  shipped: "On the way",
  delivered: "Delivered",
  ndr: "Delivery attempt failed",
  rto_in_transit: "Returning to warehouse",
  rto_delivered: "Returned",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

/** Ordered, packed, shipped, delivered: where this order is, at a glance. */
export function OrderTimeline({ status, className }: { status: string; className?: string }) {
  const mood = orderMood(status);
  const reached = STEP_INDEX[status] ?? 0;
  const tint =
    mood === "attention" ? "bg-kart-warn" : mood === "problem" ? "bg-kart-danger" : mood === "stopped" ? "bg-kart-ink-soft" : "bg-kart-money";

  return (
    <ol className={cn("flex items-start", className)} aria-label={`Order status: ${ORDER_STATUS_LABEL[status] ?? status}`}>
      {STEPS.map((step, index) => {
        const done = index <= reached && mood !== "stopped";
        const current = index === reached;
        return (
          <li key={step.key} className="flex flex-1 flex-col items-center gap-1.5 last:flex-none">
            <div className="flex w-full items-center">
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full text-white transition-colors",
                  done ? tint : "bg-kart-line",
                  current && mood !== "done" && "ring-4 ring-current/15",
                )}
              >
                {done ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : null}
              </span>
              {index < STEPS.length - 1 ? (
                <span className={cn("h-1 flex-1 rounded-full", index < reached && mood !== "stopped" ? tint : "bg-kart-line")} />
              ) : null}
            </div>
            <span className={cn("self-start text-[11px] font-medium", done ? "text-kart-ink" : "text-kart-ink-soft")}>
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
