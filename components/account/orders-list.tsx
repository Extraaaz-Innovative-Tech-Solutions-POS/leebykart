"use client";

import {
  Fragment,
  Suspense,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import Link from "@/components/language/link";
import { useLocale, useTranslations } from "next-intl";
import { AlertCircle, Package, Search, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList } from "@/components/ui/tabs";
import { UnderlineTabsTrigger } from "@/components/admin/underline-tabs";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useSuspenseResource } from "@/hooks/use-suspense-resource";
import { leadProduct } from "@/lib/customers/overview-attention";
import { IN_PROGRESS_FILTER } from "@/lib/orders/order-list-status";
import { orderRowNote } from "@/lib/orders/order-row-note";
import { OrderRow, type OrderRowData } from "./order-row";

// Matches the server default limit for /api/orders (parsePageLimit defaultLimit).
const ORDERS_PAGE_SIZE = 10;

/** How long the search box rests before it asks the server. */
const SEARCH_DEBOUNCE_MS = 300;

interface OrderItem {
  productId: string;
  name: string;
  image?: string;
  quantity: number;
  price: number;
  purchaseType?: string;
  preorderReleaseDate?: string;
  preorderStatus?: string;
}

/** One seller's consignment; only sent for orders that span sellers. */
interface Shipment {
  _id?: string;
  vendorId?: string;
  vendorName?: string;
  status: string;
}

interface Order {
  _id: string;
  orderNumber: string;
  status: string;
  total: number;
  items: OrderItem[];
  subOrders?: Shipment[];
  carrier?: string;
  trackingNumber?: string;
  addressHold?: {
    state?: string | null;
    deadlineAt?: string | null;
    customerConfirmedAt?: string | null;
  };
  hasPreorder?: boolean;
  preorderStatus?: string;
  preorderReleaseDate?: string;
  createdAt: string;
}

type OrdersFilter = "all" | "regular" | "preorders";

/** What the tabs above the list ask for; "in progress" is every order on its way. */
type StatusTab = "all" | typeof IN_PROGRESS_FILTER | "delivered" | "cancelled";

const STATUS_TABS: StatusTab[] = [
  "all",
  IN_PROGRESS_FILTER,
  "delivered",
  "cancelled",
];

interface CustomerOrdersListProps {
  filter?: OrdersFilter;
  emptyTitle?: string;
  emptyDescription?: string;
  /**
   * The tabs and the search box. On by default; the pre-orders list is a few
   * rows and leaves them out.
   */
  showFilters?: boolean;
}

/** The pages loaded so far, held as one list so "Load more" survives a visit away. */
interface LoadedOrders {
  orders: Order[];
  page: number;
  hasNext: boolean;
  /** Orders matching the query across every page, for "Showing x of y". */
  total: number;
}

// Fetch a single page from the server-paginated /api/orders (defaultLimit=10).
// Previously this component fetched with no page/limit and rendered only the
// first page as if it were the whole history, hiding every order past the
// 10th. Now it reads the pagination envelope and appends via "Load more".
async function fetchOrdersPage(
  filter: OrdersFilter,
  status: StatusTab,
  search: string,
  nextPage: number,
): Promise<Omit<LoadedOrders, "orders" | "page"> & { list: Order[] }> {
  const params = new URLSearchParams();
  params.set("page", String(nextPage));
  params.set("limit", String(ORDERS_PAGE_SIZE));
  if (filter === "preorders") params.set("type", "preorders");
  if (filter === "regular") params.set("type", "regular");
  if (status !== "all") params.set("status", status);
  if (search) params.set("q", search);

  const res = await fetch(`/api/orders?${params.toString()}`);
  const data = await res.json();
  if (!data.success) {
    throw new Error(data.message || "Failed to load orders");
  }

  const payload = data.data;
  const list: Order[] = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload)
      ? payload
      : [];
  return {
    list,
    hasNext: Boolean(payload?.pagination?.hasNext),
    total: Number(payload?.pagination?.total ?? list.length),
  };
}

function toRowData(order: Order): OrderRowData {
  const { product, moreItems } = leadProduct(order.items);
  return {
    id: order._id,
    orderNumber: order.orderNumber,
    status: order.status,
    total: order.total,
    createdAt: order.createdAt,
    product,
    moreItems,
    itemCount: order.items.length,
  };
}

/**
 * The list's loading state: the rows' own shape, so nothing moves when they
 * arrive. `toolbar` adds the tabs and search line the list draws above them.
 */
export function OrdersListSkeleton({
  rows = 3,
  toolbar = false,
}: {
  rows?: number;
  toolbar?: boolean;
}) {
  return (
    <div className="space-y-6">
      {toolbar ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
          <Skeleton className="h-10 w-full max-w-sm" />
          <Skeleton className="h-10 w-full sm:w-72" />
        </div>
      ) : null}
      <div className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
        {Array.from({ length: rows }).map((_, index) => (
          <div
            key={index}
            className="grid min-h-24 grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-4 sm:gap-x-4 sm:px-5 sm:py-5"
          >
            <Skeleton className="size-14 rounded-lg" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-3/5" />
              <Skeleton className="h-3.5 w-2/5" />
            </div>
            <div className="flex flex-col items-end gap-2">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-5 w-14 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CustomerOrdersList({
  filter = "all",
  emptyTitle,
  emptyDescription,
  showFilters = filter !== "preorders",
}: CustomerOrdersListProps) {
  const t = useTranslations();
  const tf = useFallbackTranslator(t);
  const [status, setStatus] = useState<StatusTab>("all");
  const [search, setSearch] = useState("");
  // What the server is asked: the search box once it has rested.
  const [query, setQuery] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const clearFilters = () => {
    setStatus("all");
    setSearch("");
    setQuery("");
  };

  const tabLabel = (tab: StatusTab) => {
    switch (tab) {
      case "all":
        return tf("orders.list.all", "All");
      case IN_PROGRESS_FILTER:
        return tf("orders.list.inProgress", "In progress");
      case "delivered":
        return t("orders.delivered");
      case "cancelled":
        return t("orders.cancelled");
    }
  };

  return (
    <div className="space-y-6">
      {showFilters ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-6 sm:border-b">
          <Tabs
            value={status}
            onValueChange={(value) => setStatus(value as StatusTab)}
            className="min-w-0"
          >
            <div className="scrollbar-hide -mx-1 flex overflow-x-auto border-b sm:border-b-0">
              <TabsList className="h-auto w-fit justify-start gap-1 rounded-none bg-transparent p-0 px-1">
                {STATUS_TABS.map((tab) => (
                  <UnderlineTabsTrigger key={tab} value={tab}>
                    {tabLabel(tab)}
                  </UnderlineTabsTrigger>
                ))}
              </TabsList>
            </div>
          </Tabs>
          <div className="relative sm:mb-2 sm:w-72">
            <label htmlFor="orders-search" className="sr-only">
              {tf("orders.list.searchLabel", "Search orders")}
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="orders-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tf(
                "orders.list.searchPlaceholder",
                "Search order number or product",
              )}
              className="h-11 pl-9 sm:h-10"
            />
          </div>
        </div>
      ) : null}

      {/* Its own boundary, so a new tab or search shows the rows' skeleton while
          the tabs and the box above it stay where they are. */}
      <Suspense fallback={<OrdersListSkeleton />}>
        <OrdersResults
          filter={filter}
          status={status}
          query={query}
          emptyTitle={emptyTitle}
          emptyDescription={emptyDescription}
          onClearFilters={clearFilters}
        />
      </Suspense>
    </div>
  );
}

function OrdersResults({
  filter,
  status,
  query,
  emptyTitle,
  emptyDescription,
  onClearFilters,
}: {
  filter: OrdersFilter;
  status: StatusTab;
  query: string;
  emptyTitle?: string;
  emptyDescription?: string;
  onClearFilters: () => void;
}) {
  const t = useTranslations();
  const tf = useFallbackTranslator(t);
  const locale = useLocale();

  // Every answer is held per url, so a tab visited again shows at once. The
  // `/api/orders?` prefix is what other pages invalidate it by.
  const params = new URLSearchParams({
    type: filter,
    limit: String(ORDERS_PAGE_SIZE),
  });
  if (status !== "all") params.set("status", status);
  if (query) params.set("q", query);

  // Suspends on the first page — the list pages wrap this in
  // `<ClientSuspense>` with the list skeleton. Opening an order and coming
  // back renders the held list, "Load more" pages included, with no request.
  const { data, error, mutate, refresh } = useSuspenseResource<LoadedOrders>(
    `/api/orders?${params.toString()}`,
    {
      load: async () => {
        const { list, hasNext, total } = await fetchOrdersPage(
          filter,
          status,
          query,
          1,
        );
        return { orders: list, page: 1, hasNext, total };
      },
    },
  );
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const orders = data?.orders ?? [];
  const hasNext = data?.hasNext ?? false;
  const filtered = status !== "all" || query !== "";

  const loadMore = async () => {
    if (!data || isLoadingMore || !hasNext) return;
    setIsLoadingMore(true);
    try {
      const nextPage = data.page + 1;
      const {
        list,
        hasNext: more,
        total,
      } = await fetchOrdersPage(filter, status, query, nextPage);
      mutate((current) => {
        const seen = new Set(current.orders.map((order) => order._id));
        return {
          orders: [
            ...current.orders,
            ...list.filter((order) => !seen.has(order._id)),
          ],
          page: nextPage,
          hasNext: more,
          total,
        };
      });
    } catch {
      // Keep the already-loaded orders; the button stays available to retry.
    } finally {
      setIsLoadingMore(false);
    }
  };

  if (error) {
    return (
      <StateCard
        icon={<AlertCircle className="size-6" aria-hidden />}
        tone="negative"
        title={tf("orders.list.loadErrorTitle", "We couldn't load your orders")}
        description={tf(
          "orders.list.loadErrorDescription",
          "Check your connection and try again.",
        )}
        action={
          <Button variant="outline" onClick={() => void refresh()}>
            {t("common.tryAgain")}
          </Button>
        }
      />
    );
  }

  if (orders.length === 0) {
    if (filtered) {
      return (
        <StateCard
          icon={<SearchX className="size-6" aria-hidden />}
          tone="neutral"
          title={t("orders.noOrdersFound")}
          description={tf(
            "orders.list.noResultsDescription",
            "Try a different order number or product name.",
          )}
          action={
            <Button variant="outline" onClick={onClearFilters}>
              {tf("orders.list.clearFilters", "Clear filters")}
            </Button>
          }
        />
      );
    }
    return (
      <StateCard
        icon={<Package className="size-6" aria-hidden />}
        tone="primary"
        title={emptyTitle || t("orders.noOrders")}
        description={
          emptyDescription ||
          tf(
            "orders.list.emptyDescription",
            "Your orders will show up here once you place one.",
          )
        }
        action={
          <Button asChild>
            <Link href="/products">{t("orders.browseProducts")}</Link>
          </Button>
        }
      />
    );
  }

  // A heading each time the month changes: the list is newest first, so each
  // month is one run, and the rows below its heading can drop the year.
  const monthOf = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
  });
  const rows = orders.map((order, index) => {
    const month = monthOf.format(new Date(order.createdAt));
    const before = orders[index - 1];
    return {
      order,
      month,
      heading: !before || monthOf.format(new Date(before.createdAt)) !== month,
    };
  });

  return (
    <div className="space-y-4">
      <div className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
        {rows.map(({ order, month, heading }) => (
          <Fragment key={order._id}>
            {heading ? (
              <div className="bg-muted/50 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground sm:px-5">
                {month}
              </div>
            ) : null}
            <OrderRow
              order={toRowData(order)}
              locale={locale}
              note={orderRowNote(order)}
            />
          </Fragment>
        ))}
      </div>

      {hasNext ? (
        <div className="flex flex-col items-center gap-3 pt-2">
          <p className="text-[13px] leading-5 text-muted-foreground">
            {tf("orders.list.showing", "Showing {shown} of {total}", {
              shown: orders.length,
              total: data?.total ?? orders.length,
            })}
          </p>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => void loadMore()}
            disabled={isLoadingMore}
          >
            {isLoadingMore
              ? t.has("common.loading")
                ? t("common.loading")
                : "Loading..."
              : t("common.loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const STATE_TONES = {
  primary: "bg-primary/10 text-store-link",
  neutral: "bg-status-neutral text-status-on-neutral",
  negative: "bg-status-negative text-status-on-negative",
} as const;

/** One calm message in the list's own frame: the list is empty, or could not load. */
function StateCard({
  icon,
  tone,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  tone: keyof typeof STATE_TONES;
  title: string;
  description: string;
  action: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-xl border bg-card px-6 py-12 text-center shadow-sm">
      <div
        className={`mb-4 flex size-14 items-center justify-center rounded-full ${STATE_TONES[tone]}`}
      >
        {icon}
      </div>
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      <div className="mt-5">{action}</div>
    </div>
  );
}
