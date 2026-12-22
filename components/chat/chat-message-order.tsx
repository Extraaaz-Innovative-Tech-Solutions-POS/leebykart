"use client";

import { useLocale, useTranslations } from "next-intl";
import { ChevronRight, Receipt } from "lucide-react";
import Link from "@/components/language/link";
import { cn } from "@/lib/utils";
import { resolveCurrency } from "@/lib/intl/currencies";
import { formatCurrency } from "@/lib/intl/money";
import type { ConversationMessageDTO } from "@/lib/conversations/types";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";

export type MessageOrder = NonNullable<ConversationMessageDTO["order"]>;

/** English words for the order statuses, which double as the `chat.orderStatus.*` source strings. */
const ORDER_STATUS_FALLBACKS: Record<string, string> = {
  preordered: "Pre-ordered",
  pending: "Pending",
  processing: "Processing",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

/**
 * What an order card says under its number: when it was placed, how many items
 * (of this store's, in a seller's conversation), and the first one's name.
 */
export function useOrderSummary(order: MessageOrder) {
  const locale = useLocale();
  const t = useTranslations("chat");
  const tr = useFallbackTranslator(t);
  const { code, locale: currencyLocale } = resolveCurrency(order.currency);
  const placed = new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
    new Date(order.placedAt),
  );
  return {
    title: tr("messageOrder.title", "Order #{number}", {
      number: order.orderNumber,
    }),
    detail: [
      placed,
      order.itemCount === 1
        ? tr("messageOrder.itemOne", "1 item")
        : tr("messageOrder.items", "{count} items", { count: order.itemCount }),
    ].join(" · "),
    status: tr(
      `orderStatus.${order.status}`,
      ORDER_STATUS_FALLBACKS[order.status] || order.status,
    ),
    total:
      typeof order.total === "number"
        ? formatCurrency(order.total, code, currencyLocale)
        : undefined,
  };
}

/**
 * An order the shopper asked about, as it was when they sent it: its number,
 * date, items, status and total, opening the order's page where the viewer
 * has one (`href`). The total is left out where it would show other sellers'
 * sales.
 */
export function ChatMessageOrder({
  order,
  own = false,
  href,
}: {
  order: MessageOrder;
  own?: boolean;
  href?: string;
}) {
  const summary = useOrderSummary(order);
  const className = cn(
    "flex w-80 max-w-full items-center gap-3 rounded-[20px] border border-transparent bg-card p-2.5 pe-3 text-foreground shadow-md transition-colors dark:border-border",
    href && "hover:bg-muted/60",
    own ? "self-end" : "self-start",
  );
  const body = (
    <>
      <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-muted">
        {order.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={order.imageUrl}
            alt=""
            loading="lazy"
            className="size-full object-cover"
          />
        ) : (
          <Receipt className="size-5 text-muted-foreground" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold leading-snug">
          {summary.title}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {summary.detail}
        </span>
        <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-xs">
          <span className="font-medium">{summary.status}</span>
          {summary.total ? (
            <span className="text-sm font-semibold tabular-nums">
              {summary.total}
            </span>
          ) : null}
        </span>
      </span>
      {href ? (
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
          aria-hidden="true"
        />
      ) : null}
    </>
  );

  return href ? (
    <Link href={href} aria-label={summary.title} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
