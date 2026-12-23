"use client";

import { useMemo } from "react";
import { motion } from "motion/react";
import { ArrowRight, Banknote, PackagePlus, PauseCircle, ShoppingBag, Sparkles, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "@/components/language/link";
import { useRouter } from "@/hooks/use-locale-navigation";
import { ActionCard, type KartTone } from "@/components/kart/action-card";
import { compactRupees, relativeDay, rupees } from "@/components/kart/format";
import { ORDER_STATUS_LABEL, orderMood } from "@/components/kart/order-timeline";
import { Shimmer } from "@/components/kart/primitives";
import { WalletCard } from "@/components/kart/wallet-card";
import { CatalogueCard, useSellFlow } from "@/components/seller/sell-sheet";
import {
  useCatalogue,
  useSellerOrders,
  useWallet,
  type CatalogueItem,
  type SellerOrder,
  type SellerViewer,
  type WalletSummary,
} from "@/components/seller/seller-data";
import { useSeller } from "@/components/seller/seller-shell";
import { SETTLEMENT } from "@/lib/extraaaz/policy";
import { cn } from "@/lib/utils";

const DAY = 86_400_000;

export const EMPTY_WALLET: WalletSummary = { balancePaise: 0, heldPaise: 0, availablePaise: 0, pendingWithdrawalPaise: 0 };

export function TodayScreen() {
  const viewer = useSeller();
  const catalogue = useCatalogue();
  const orders = useSellerOrders();
  const wallet = useWallet();
  const { sell, sheet } = useSellFlow(() => void catalogue.reload());
  return (
    <>
      <TodayView
        viewer={viewer}
        items={catalogue.data?.items ?? null}
        orders={orders.data?.orders ?? null}
        wallet={wallet.data ? (wallet.data.summary ?? EMPTY_WALLET) : null}
        onSell={sell}
      />
      {sheet}
    </>
  );
}

function greeting(now: Date) {
  const h = now.getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

interface Nudge {
  key: string;
  icon: LucideIcon;
  tone: KartTone;
  title: string;
  description: string;
  cta: string;
  href: string;
}

/** What needs the seller today, most urgent first; never more than four. */
function nudges(items: CatalogueItem[], orders: SellerOrder[], wallet: WalletSummary | null, now: number): Nudge[] {
  const out: Nudge[] = [];
  const ndr = orders.filter((o) => o.status === "ndr").length;
  if (ndr) {
    out.push({
      key: "ndr",
      icon: TriangleAlert,
      tone: "danger",
      title: `${ndr} ${ndr === 1 ? "delivery" : "deliveries"} failed`,
      description: "Call the customer before the courier sends it back.",
      cta: "Fix now",
      href: "/seller/orders?status=ndr",
    });
  }
  const paused = items.filter((i) => i.listing?.status === "paused").length;
  if (paused) {
    out.push({
      key: "paused",
      icon: PauseCircle,
      tone: "warn",
      title: `${paused} ${paused === 1 ? "product is" : "products are"} paused`,
      description: "The cost went up or you paused it. Set a new price to sell again.",
      cta: "Review",
      href: "/seller/products?show=paused",
    });
  }
  const fresh = orders.filter((o) => o.status === "received" && now - new Date(o.createdAt).getTime() < DAY).length;
  if (fresh) {
    out.push({
      key: "new",
      icon: ShoppingBag,
      tone: "money",
      title: `${fresh} new ${fresh === 1 ? "order" : "orders"} today`,
      description: "We're packing them. Tracking shows up as soon as they ship.",
      cta: "See orders",
      href: "/seller/orders",
    });
  }
  if (wallet && wallet.availablePaise >= SETTLEMENT.minimumWithdrawalPaise) {
    out.push({
      key: "withdraw",
      icon: Banknote,
      tone: "money",
      title: `${rupees(wallet.availablePaise)} is ready for your bank`,
      description: "Withdraw it whenever you like.",
      cta: "Withdraw",
      href: "/seller/wallet",
    });
  }
  if (!items.some((i) => i.listing)) {
    out.push({
      key: "first",
      icon: PackagePlus,
      tone: "accent",
      title: "List your first product",
      description: "Pick a product, set your price and share it. We ship it for you.",
      cta: "Start",
      href: "/seller/catalogue",
    });
  }
  return out.slice(0, 4);
}

export function TodayView({
  viewer,
  items,
  orders,
  wallet,
  onSell,
}: {
  viewer: SellerViewer;
  items: CatalogueItem[] | null;
  orders: SellerOrder[] | null;
  wallet: WalletSummary | null;
  onSell: (item: CatalogueItem) => void;
}) {
  const router = useRouter();
  const now = useMemo(() => new Date(), []);
  const firstName = (viewer.userName || viewer.vendor?.storeName || "").split(" ")[0];
  const todo = useMemo(() => (items && orders ? nudges(items, orders, wallet, now.getTime()) : null), [items, orders, wallet, now]);
  const picks = useMemo(
    () =>
      (items ?? [])
        .filter((i) => !i.listing && i.stock > 0 && i.seller)
        .sort((a, b) => (b.seller?.earnAtSuggestedPaise ?? 0) - (a.seller?.earnAtSuggestedPaise ?? 0))
        .slice(0, 10),
    [items],
  );
  const stats = useMemo(() => {
    if (!items || !orders) return null;
    const weekAgo = now.getTime() - 7 * DAY;
    const counted = orders.filter((o) => o.status !== "cancelled" && o.status !== "refunded");
    return {
      selling: items.filter((i) => i.listing?.status === "published").length,
      week: counted.filter((o) => new Date(o.createdAt).getTime() >= weekAgo).length,
      earned: counted.filter((o) => o.status === "delivered").reduce((s, o) => s + (o.split?.totals?.sellerPaise ?? 0), 0),
    };
  }, [items, orders, now]);

  return (
    <div className="grid gap-8">
      <motion.header initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
        <p className="text-sm font-medium text-kart-ink-soft">
          {now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
        </p>
        <h1 className="mt-1 text-[28px] font-semibold leading-tight tracking-tight sm:text-4xl">
          {greeting(now)}
          {firstName ? `, ${firstName}` : ""}
        </h1>
      </motion.header>

      <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
        {wallet ? (
          <WalletCard
            availablePaise={wallet.availablePaise}
            heldPaise={wallet.heldPaise}
            pendingWithdrawalPaise={wallet.pendingWithdrawalPaise}
            action={
              <Link
                href="/seller/wallet"
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-kart-ink transition-transform active:scale-[0.97]"
              >
                Open wallet <ArrowRight className="size-4" aria-hidden />
              </Link>
            }
          />
        ) : (
          <Shimmer className="h-52 rounded-[28px]" />
        )}
        <div className="grid grid-cols-3 gap-3 lg:grid-cols-1">
          <Stat label="Selling now" value={stats ? String(stats.selling) : null} href="/seller/products" />
          <Stat label="Orders this week" value={stats ? String(stats.week) : null} href="/seller/orders" />
          <Stat label="Earned so far" value={stats ? compactRupees(stats.earned) : null} href="/seller/wallet" money />
        </div>
      </div>

      <section aria-labelledby="today-todo">
        <h2 id="today-todo" className="text-lg font-semibold tracking-tight">
          For you today
        </h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {!todo ? (
            <>
              <Shimmer className="h-20" />
              <Shimmer className="h-20" />
            </>
          ) : todo.length ? (
            todo.map((n, i) => (
              <motion.div key={n.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
                <ActionCard icon={n.icon} tone={n.tone} title={n.title} description={n.description} cta={n.cta} onSelect={() => router.push(n.href)} />
              </motion.div>
            ))
          ) : (
            <div className="flex items-center gap-3 rounded-[20px] bg-kart-money-soft p-4 text-sm font-medium text-kart-money sm:col-span-2">
              <Sparkles className="size-5 shrink-0" aria-hidden />
              All caught up. Share a product to bring in your next order.
            </div>
          )}
        </div>
      </section>

      {picks.length ? (
        <section aria-labelledby="today-picks">
          <div className="flex items-end justify-between">
            <div>
              <h2 id="today-picks" className="text-lg font-semibold tracking-tight">
                Picked for you
              </h2>
              <p className="text-sm text-kart-ink-soft">Earn the most per order</p>
            </div>
            <Link href="/seller/catalogue" className="text-sm font-semibold text-kart-accent">
              See all
            </Link>
          </div>
          <div className="-mx-4 mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:-mx-6 sm:px-6 md:mx-0 md:px-0">
            {picks.map((item) => (
              <CatalogueCard key={item._id} item={item} onSell={onSell} className="w-40 shrink-0 snap-start sm:w-48" />
            ))}
          </div>
        </section>
      ) : null}

      {orders?.length ? (
        <section aria-labelledby="today-orders">
          <div className="flex items-end justify-between">
            <h2 id="today-orders" className="text-lg font-semibold tracking-tight">
              Latest orders
            </h2>
            <Link href="/seller/orders" className="text-sm font-semibold text-kart-accent">
              All orders
            </Link>
          </div>
          <ul className="mt-3 divide-y divide-kart-line overflow-hidden rounded-[20px] bg-kart-surface shadow-kart">
            {orders.slice(0, 4).map((o) => (
              <li key={o._id}>
                <Link href="/seller/orders" className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-kart-paper">
                  <MoodDot status={o.status} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{o.lines[0]?.title ?? o.number}</p>
                    <p className="text-xs text-kart-ink-soft">
                      {ORDER_STATUS_LABEL[o.status] ?? o.status} · {relativeDay(o.createdAt)}
                    </p>
                  </div>
                  {o.split?.totals?.sellerPaise ? (
                    <span className="text-sm font-semibold tabular-nums text-kart-money">+{rupees(o.split.totals.sellerPaise)}</span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Stat({ label, value, href, money }: { label: string; value: string | null; href: string; money?: boolean }) {
  return (
    <Link href={href} className="flex flex-col justify-center rounded-[20px] bg-kart-surface p-4 shadow-kart transition-shadow hover:shadow-kart-lift">
      <span className="text-xs font-medium leading-tight text-kart-ink-soft">{label}</span>
      {value === null ? (
        <Shimmer className="mt-1.5 h-7 w-12 rounded-lg" />
      ) : (
        <span className={cn("mt-0.5 text-2xl font-semibold tabular-nums tracking-tight", money && "text-kart-money")}>{value}</span>
      )}
    </Link>
  );
}

export function MoodDot({ status }: { status: string }) {
  const mood = orderMood(status);
  return (
    <span
      aria-hidden
      className={cn(
        "size-2.5 shrink-0 rounded-full",
        mood === "done" && "bg-kart-money",
        mood === "progress" && "bg-kart-accent",
        mood === "attention" && "bg-kart-warn",
        mood === "problem" && "bg-kart-danger",
        mood === "stopped" && "bg-kart-ink-soft",
      )}
    />
  );
}
