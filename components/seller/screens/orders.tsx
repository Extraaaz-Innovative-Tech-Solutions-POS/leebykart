"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { motion } from "motion/react";
import { ExternalLink, MapPin, ShoppingBag, TriangleAlert } from "lucide-react";
import Link from "@/components/language/link";
import { relativeDay, rupees } from "@/components/kart/format";
import { ORDER_STATUS_LABEL, OrderTimeline, orderMood } from "@/components/kart/order-timeline";
import { Chip, EmptyState, primaryButtonClass, ScreenHeader, Shimmer } from "@/components/kart/primitives";
import { useSellerOrders, type SellerOrder } from "@/components/seller/seller-data";
import { cn } from "@/lib/utils";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "active", label: "In progress" },
  { id: "attention", label: "Needs you" },
  { id: "delivered", label: "Delivered" },
  { id: "closed", label: "Cancelled and returned" },
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

function bucket(status: string): FilterId {
  const mood = orderMood(status);
  if (mood === "done") return "delivered";
  if (mood === "attention") return "attention";
  if (mood === "problem" || mood === "stopped") return "closed";
  return "active";
}

export function OrdersScreen() {
  const orders = useSellerOrders();
  const status = useSearchParams().get("status");
  return <OrdersView orders={orders.data?.orders ?? null} error={orders.error} initialFilter={status === "ndr" ? "attention" : "all"} />;
}

export function OrdersView({
  orders,
  error,
  initialFilter = "all",
}: {
  orders: SellerOrder[] | null;
  error?: string | null;
  initialFilter?: FilterId;
}) {
  const [filter, setFilter] = useState<FilterId>(initialFilter);
  const counts = useMemo(() => {
    const c: Record<FilterId, number> = { all: 0, active: 0, attention: 0, delivered: 0, closed: 0 };
    for (const o of orders ?? []) {
      c.all += 1;
      c[bucket(o.status)] += 1;
    }
    return c;
  }, [orders]);
  const shown = (orders ?? []).filter((o) => filter === "all" || bucket(o.status) === filter);

  return (
    <div className="grid gap-5">
      <ScreenHeader title="Orders" subtitle="We pack and ship every order. You earn when it's delivered." />

      {error ? (
        <EmptyState icon={ShoppingBag} title="Couldn't load your orders" description={error} />
      ) : !orders ? (
        <div className="grid gap-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Shimmer key={i} className="h-44" />
          ))}
        </div>
      ) : !orders.length ? (
        <EmptyState
          icon={ShoppingBag}
          title="No orders yet"
          description="Share your products on WhatsApp. Your first order will show up here the moment it's placed."
          action={
            <Link href="/seller/products" className={primaryButtonClass()}>
              Share a product
            </Link>
          }
        />
      ) : (
        <>
          <div className="-mr-4 flex gap-2 overflow-x-auto pr-4 [scrollbar-width:none] md:mr-0 md:pr-0">
            {FILTERS.map((f) => (
              <Chip key={f.id} selected={filter === f.id} count={counts[f.id]} onClick={() => setFilter(f.id)}>
                {f.label}
              </Chip>
            ))}
          </div>
          <ul className="grid gap-3 lg:grid-cols-2">
            {shown.map((order, i) => (
              <motion.li key={order._id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 8) * 0.04 }}>
                <OrderCard order={order} />
              </motion.li>
            ))}
          </ul>
          {!shown.length ? <p className="py-8 text-center text-sm text-kart-ink-soft">No orders in this list.</p> : null}
        </>
      )}
    </div>
  );
}

function OrderCard({ order }: { order: SellerOrder }) {
  const mood = orderMood(order.status);
  const earn = order.split?.totals?.sellerPaise ?? 0;
  const shipment = order.shipments?.find((s) => s.trackingUrl || s.awb);
  const place = [order.customer?.address?.city, order.customer?.address?.state].filter(Boolean).join(", ");
  const items = order.lines.reduce((s, l) => s + l.quantity, 0);

  return (
    <article className="grid gap-4 rounded-[20px] bg-kart-surface p-4 shadow-kart">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{order.lines[0]?.title ?? "Order"}</p>
          <p className="mt-0.5 text-xs text-kart-ink-soft">
            {order.lines.length > 1 ? `+${order.lines.length - 1} more · ` : ""}
            {items} {items === 1 ? "item" : "items"} · #{order.externalNumber || order.number} · {relativeDay(order.createdAt)}
          </p>
        </div>
        <span
          className={cn(
            "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold",
            order.payment === "cod" ? "bg-kart-warn-soft text-kart-warn" : "bg-kart-money-soft text-kart-money",
          )}
        >
          {order.payment === "cod" ? "Cash on delivery" : "Paid online"}
        </span>
      </header>

      <OrderTimeline status={order.status} />

      {mood === "attention" ? (
        <p className="flex items-start gap-2 rounded-2xl bg-kart-warn-soft p-3 text-xs font-medium text-kart-warn">
          <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
          The courier couldn&apos;t deliver. Call your customer and confirm the address and a good time, or it goes back.
        </p>
      ) : mood === "problem" || mood === "stopped" ? (
        <p className="rounded-2xl bg-kart-paper p-3 text-xs font-medium text-kart-ink-soft">
          {ORDER_STATUS_LABEL[order.status] ?? order.status}. Nothing is added to your wallet for this order.
        </p>
      ) : null}

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-kart-line pt-3">
        <div className="flex min-w-0 items-center gap-3 text-xs text-kart-ink-soft">
          <span className="font-semibold tabular-nums text-kart-ink">{rupees(order.totalPaise)}</span>
          {place ? (
            <span className="inline-flex min-w-0 items-center gap-1 truncate">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              {place}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          {shipment?.trackingUrl ? (
            <a
              href={shipment.trackingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-kart-accent"
            >
              Track <ExternalLink className="size-3.5" aria-hidden />
            </a>
          ) : null}
          {earn > 0 && mood !== "problem" && mood !== "stopped" ? (
            <span className="rounded-full bg-kart-money-soft px-2.5 py-1 text-xs font-semibold tabular-nums text-kart-money">
              {mood === "done" ? "Earned" : "You'll earn"} {rupees(earn)}
            </span>
          ) : null}
        </div>
      </footer>
    </article>
  );
}
