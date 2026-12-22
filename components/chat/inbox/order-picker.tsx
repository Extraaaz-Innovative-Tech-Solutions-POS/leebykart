"use client";

import { useEffect, useState } from "react";
import { Loader2, Receipt, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  useOrderSummary,
  type MessageOrder,
} from "@/components/chat/chat-message-order";

interface OrderPickerProps {
  conversationId: string;
  disabled?: boolean;
  onPick: (order: MessageOrder) => void;
  labels: {
    button: string;
    empty: string;
    error: string;
    ask: (title: string) => string;
  };
}

/** One answer of the order list, with the conversation it answers. */
interface OrderList {
  key: string;
  orders: MessageOrder[];
  error?: string;
}

/**
 * The shopper's "ask about an order" button: a popover with their latest
 * orders (in a seller's conversation, those that hold that seller's goods).
 * Picking one puts it on the message, to send as a card the store can open.
 */
export function OrderPicker({
  conversationId,
  disabled = false,
  onPick,
  labels,
}: OrderPickerProps) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<OrderList | null>(null);
  const loading = open && result?.key !== conversationId;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch(`/api/chat/conversations/${conversationId}/orders`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.success) {
          throw new Error(payload?.message || labels.error);
        }
        setResult({ key: conversationId, orders: payload.data.orders || [] });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({
          key: conversationId,
          orders: [],
          error: error instanceof Error ? error.message : labels.error,
        });
      });
    return () => controller.abort();
  }, [open, conversationId, labels.error]);

  const orders = result?.key === conversationId ? result.orders : [];

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Read again the next time it opens: an order may have been placed since.
        if (!next) setResult(null);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 rounded-full"
          disabled={disabled}
          aria-label={labels.button}
          title={labels.button}
        >
          <Receipt className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        className="w-[min(22rem,calc(100vw-2rem))] p-0"
      >
        <div className="max-h-80 overflow-y-auto p-1.5" aria-busy={loading}>
          {loading ? (
            <div className="grid h-24 place-items-center">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : result?.error ? (
            <p className="px-3 py-6 text-center text-sm text-destructive">
              {result.error}
            </p>
          ) : orders.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {labels.empty}
            </p>
          ) : (
            <ul className="space-y-0.5">
              {orders.map((order) => (
                <li key={order.orderId}>
                  <OrderRow
                    order={order}
                    ask={labels.ask}
                    onPick={() => {
                      onPick(order);
                      setOpen(false);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function OrderRow({
  order,
  ask,
  onPick,
}: {
  order: MessageOrder;
  ask: (title: string) => string;
  onPick: () => void;
}) {
  const summary = useOrderSummary(order);
  return (
    <button
      type="button"
      className="flex w-full items-center gap-3 rounded-xl p-1.5 text-start hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
      aria-label={ask(summary.title)}
      onClick={onPick}
    >
      <OrderThumb imageUrl={order.imageUrl} className="size-11" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{summary.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {summary.detail}
        </span>
      </span>
      <span className="shrink-0 text-end text-xs">
        <span className="block font-medium">{summary.status}</span>
        {summary.total ? (
          <span className="block font-semibold tabular-nums">{summary.total}</span>
        ) : null}
      </span>
    </button>
  );
}

/**
 * The order on a message before it is sent, above the field: its number and
 * summary, and a way to take it off.
 */
export function AttachedOrder({
  order,
  onRemove,
  removeLabel,
}: {
  order: MessageOrder;
  onRemove: () => void;
  removeLabel: string;
}) {
  const summary = useOrderSummary(order);
  return (
    <div className="mb-2 flex items-center gap-3 rounded-2xl bg-muted/60 p-2 pe-1.5">
      <OrderThumb imageUrl={order.imageUrl} className="size-12" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{summary.title}</p>
        <p className="truncate text-xs text-muted-foreground">{summary.detail}</p>
      </div>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-8 shrink-0 rounded-full"
        onClick={onRemove}
        aria-label={removeLabel}
        title={removeLabel}
      >
        <X />
      </Button>
    </div>
  );
}

function OrderThumb({
  imageUrl,
  className,
}: {
  imageUrl?: string;
  className?: string;
}) {
  return (
    <span
      className={`grid shrink-0 place-items-center overflow-hidden rounded-xl bg-muted ${className ?? ""}`}
    >
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="" loading="lazy" className="size-full object-cover" />
      ) : (
        <Receipt className="size-4 text-muted-foreground" aria-hidden="true" />
      )}
    </span>
  );
}
