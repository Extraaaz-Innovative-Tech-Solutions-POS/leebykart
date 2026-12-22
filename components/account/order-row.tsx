"use client";

import Link from "@/components/language/link";
import { useTranslations } from "next-intl";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useCurrency } from "@/providers/currency-provider";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { cn } from "@/lib/utils";
import { ORDER_STATUS_CLASSES } from "@/lib/theme-colors/status";
import type { OverviewProduct } from "@/lib/customers/overview-attention";
import type { OrderRowNote } from "@/lib/orders/order-row-note";
import { getPreorderStatusLabel } from "@/lib/orders/preorder-status-label";
import { formatPreorderReleaseDate } from "@/lib/products/preorder-date";
import { ProductThumb, orderStatusLabel } from "./overview-attention";

/**
 * One order, as a row of a list.
 *
 * The account overview's Recent Orders and the My Orders page are the same
 * list at two lengths, so they share this row: a shopper recognises an order
 * by what was in it, not by its number, and a status they read in one place
 * must look the same in the other.
 *
 * The whole row opens the order. The link is the product's name, stretched over
 * the row, because a link that wrapped everything could not hold the note's own
 * link — an anchor inside an anchor.
 */
export interface OrderRowData {
  id: string;
  orderNumber: string;
  status: string;
  total: number;
  createdAt: string;
  /** The order's first line. */
  product: OverviewProduct;
  /** Lines beyond the first. */
  moreItems: number;
  itemCount: number;
}

type NoteTone = "muted" | "warning";

/** The note's words, the colour they are said in and where its link goes. */
interface NoteView {
  text: string;
  tone: NoteTone;
  link?: string;
}

export function OrderRow({
  order,
  locale,
  note = null,
  showYear = false,
}: {
  order: OrderRowData;
  locale: string;
  /** What is worth saying beyond the badge; most rows have none. */
  note?: OrderRowNote | null;
  /** A list with no month heading above it has to say the year itself. */
  showYear?: boolean;
}) {
  const t = useTranslations();
  const tf = useFallbackTranslator(t);
  const { formatPrice } = useCurrency();

  const href = `/account/orders/${order.id}`;
  const date = new Date(order.createdAt).toLocaleDateString(
    locale,
    showYear
      ? { year: "numeric", month: "short", day: "numeric" }
      : { month: "short", day: "numeric" },
  );
  const plusMore = (count: number) =>
    tf("account.overview.plusMore", "+{count} more", { count });
  const status = orderStatusLabel(t, order.status);
  const total = formatPrice(order.total);
  const view = note ? noteView(note, { t, tf, locale }) : null;

  return (
    <div className="relative grid min-h-24 grid-cols-[3.5rem_minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-4 transition-colors hover:bg-muted/50 sm:grid-cols-[3.5rem_minmax(0,1fr)_auto_1.25rem] sm:items-center sm:gap-x-4 sm:px-5 sm:py-5">
      <ProductThumb
        product={order.product}
        // `sm:row-span-4` is the `grid-row` shorthand and would reset the
        // start, so the start is said again after it.
        className="col-start-1 row-span-3 row-start-1 size-14 sm:row-span-4 sm:row-start-1 sm:size-14 sm:self-center"
      />

      <div className="col-start-2 row-start-1 flex min-w-0 items-baseline gap-1.5">
        <Link
          href={href}
          aria-label={[
            [order.product.name || order.orderNumber, order.moreItems > 0 ? plusMore(order.moreItems) : null]
              .filter(Boolean)
              .join(" "),
            order.orderNumber,
            status,
            total,
          ].join(", ")}
          className="min-w-0 truncate text-[15px] font-semibold leading-[22px] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
        >
          {order.product.name || order.orderNumber}
        </Link>
        {order.moreItems > 0 ? (
          <span className="shrink-0 text-sm leading-[22px] text-muted-foreground">
            {plusMore(order.moreItems)}
          </span>
        ) : null}
      </div>

      <p className="col-start-2 row-start-2 text-[13px] leading-5 text-muted-foreground">
        {order.orderNumber} · {date}
        {/* The count would wrap the line on a phone, where "+N more" already
            says there is more than one. */}
        <span className="hidden sm:inline">
          {" "}
          · {t("cart.itemCount", { count: order.itemCount })}
        </span>
      </p>

      <span className="col-start-3 row-start-1 justify-self-end whitespace-nowrap text-base font-semibold leading-6 tabular-nums">
        {total}
      </span>

      <Badge
        variant="secondary"
        className={cn(
          "col-start-2 row-start-3 mt-1 justify-self-start sm:col-start-3 sm:row-start-2 sm:mt-0 sm:justify-self-end",
          ORDER_STATUS_CLASSES[order.status],
        )}
      >
        {status}
      </Badge>

      {view ? (
        // As with the thumbnail, `sm:col-span-1` clears the column start.
        <div className="col-span-2 col-start-2 row-start-4 mt-1.5 flex flex-col text-[13px] leading-5 sm:col-span-1 sm:col-start-2 sm:row-start-3 sm:mt-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
          <span
            className={cn(
              "font-medium",
              view.tone === "warning"
                ? "text-status-on-warning"
                : "text-muted-foreground",
            )}
          >
            {view.text}
          </span>
          {view.link ? (
            <Link
              href={href}
              className="relative z-10 inline-flex min-h-8 items-center self-start font-semibold text-store-link hover:underline sm:min-h-0"
            >
              {view.link}
              <span aria-hidden> →</span>
            </Link>
          ) : null}
        </div>
      ) : null}

      <ChevronRight
        className="col-start-4 row-span-4 row-start-1 hidden size-5 self-center text-muted-foreground sm:block"
        aria-hidden
      />
    </div>
  );
}

type Translator = ReturnType<typeof useTranslations>;
type FallbackTranslator = ReturnType<typeof useFallbackTranslator>;

function noteView(
  note: OrderRowNote,
  {
    t,
    tf,
    locale,
  }: { t: Translator; tf: FallbackTranslator; locale: string },
): NoteView {
  switch (note.kind) {
    case "address":
      return {
        tone: "warning",
        text: note.deadlineAt
          ? tf(
              "account.overview.addressDeadline",
              "Shipping is paused, correct it by {date}",
              {
                date: new Date(note.deadlineAt).toLocaleDateString(locale, {
                  month: "short",
                  day: "numeric",
                }),
              },
            )
          : tf(
              "account.overview.addressPaused",
              "Shipping is paused until the address is corrected",
            ),
        link: tf("account.overview.fixAddress", "Fix address"),
      };
    case "shipments":
      return {
        tone: "muted",
        text:
          note.stage === "delivered"
            ? tf(
                "orders.list.shipmentsDelivered",
                "{count} of {total} shipments delivered",
                { count: note.count, total: note.total },
              )
            : tf(
                "orders.list.shipmentsShipped",
                "{count} of {total} shipments sent",
                { count: note.count, total: note.total },
              ),
      };
    case "tracking":
      return {
        tone: "muted",
        text: note.carrier
          ? tf("orders.list.shippedVia", "Shipped via {carrier}", {
              carrier: note.carrier,
            })
          : `${t("orders.trackingNumber")}: ${note.trackingNumber}`,
        link: t("orders.trackOrder"),
      };
    case "preorder": {
      const label =
        getPreorderStatusLabel(note.status || undefined) ||
        t("orders.preorderDetails.title");
      const release = formatPreorderReleaseDate(note.releaseDate, { locale });
      return {
        tone: "muted",
        text: release
          ? `${label} · ${t("orders.preorderDetails.expected", { date: release })}`
          : label,
      };
    }
  }
}
