import { Suspense, type ComponentProps } from "react";
import { CircleAlert, Clock3, PackageCheck, PackagePlus, Truck } from "lucide-react";
import Link from "@/components/language/link";
import {
  AdminStatsStrip,
  AdminStatsStripSkeleton,
  type AdminStatsStripItem,
} from "@/components/admin/admin-stats-strip";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { DispatchBoard } from "@/components/admin/delivery/dispatch-board";
import { DispatchMapPane } from "@/components/admin/delivery/dispatch-map-pane";
import { dispatchViewOf, statusInView } from "@/components/admin/delivery/dispatch/views";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { WarningBanner } from "@/components/ui/warning-banner";
import { parsePageQuery } from "@/lib/api/validate";
import { resolveDateFilter } from "@/lib/date-filter";
import { listDeliveryBranches } from "@/lib/delivery/branches";
import {
  countDispatchViews,
  oldestFirst,
  readDispatchBoardPage,
  type BoardFilters,
} from "@/lib/delivery/dispatch-board";
import { fetchDispatchStats, fetchReadyConsignmentList } from "@/lib/delivery/dispatch-list";
import { fetchRiderOptions } from "@/lib/delivery/rider-list";
import { DispatchJobListQuerySchema, type DispatchJobListQuery } from "@/lib/validations/list-query";

type SearchParams = { [key: string]: string | string[] | undefined };

/** What the board needs from Settings → Delivery. */
export interface DispatchSettings {
  deliveryOn: boolean;
  mode: "direct" | "offer";
  /** Direct mode: runs assign on their own; off, a dispatcher assigns or runs matching. */
  autoAssign: boolean;
  searchRadiusKm: number;
  zones: Array<{ id: string; name: string }>;
}

/**
 * The board's shape for its skeletons (dispatch-board.tsx: five views, five
 * data columns, Action, Refresh and Run matching now), so loading.tsx and the
 * board's own boundary draw the same one.
 */
export const DISPATCH_TABLE_SKELETON = {
  columns: 5,
  tabs: 5,
  headerActions: 2,
  thumbnail: false,
} satisfies ComponentProps<typeof AdminListSkeleton>;

/** The whole page while its route loads: the strip, the map's place and the board. */
export function DispatchListSkeleton() {
  return (
    <div className="space-y-4">
      <AdminStatsStripSkeleton items={5} />
      {/* The map card: its header and the map's height (dispatch-map-pane.tsx). */}
      <Skeleton className="h-[22rem] rounded-xl" />
      <AdminListSkeleton stats={0} {...DISPATCH_TABLE_SKELETON} />
    </div>
  );
}

/**
 * The dispatch board's route (/admin/dispatch), laid out as the products list
 * is (products-list-view.tsx): the figures and the board stream in on their
 * own, the map sits between them across the page, and the query string is the
 * whole state of the board.
 */
export function DispatchListView({
  settings,
  canAssign,
  searchParams,
}: {
  settings: DispatchSettings;
  canAssign: boolean;
  searchParams: SearchParams;
}) {
  const query = parsePageQuery(searchParams, DispatchJobListQuerySchema);

  return (
    <div className="space-y-4">
      {!settings.deliveryOn ? (
        <WarningBanner
          title="Rider delivery is switched off"
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/admin/settings/delivery">Open Settings → Delivery</Link>
            </Button>
          }
        >
          No job is created or assigned while it is off. Parcels already with a rider can still be finished.
        </WarningBanner>
      ) : null}

      <Suspense fallback={<AdminStatsStripSkeleton items={5} />}>
        <DispatchStats />
      </Suspense>

      <DispatchMapPane />

      <Suspense fallback={<AdminListSkeleton stats={0} {...DISPATCH_TABLE_SKELETON} />}>
        <DispatchTable query={query} settings={settings} canAssign={canAssign} />
      </Suspense>
    </div>
  );
}

async function DispatchTable({
  query,
  settings,
  canAssign,
}: {
  query: DispatchJobListQuery;
  settings: DispatchSettings;
  canAssign: boolean;
}) {
  const view = dispatchViewOf(query);
  const created = resolveDateFilter(query.date);
  const filters: BoardFilters = {
    branchId: query.branchId,
    zoneId: query.zoneId,
    riderId: query.riderId,
    status: statusInView(view, query.status),
    ...(created ? { from: created.from, to: new Date(created.to.getTime() + 1) } : {}),
    search: query.search,
  };
  const paging = { page: query.page, limit: query.limit, search: query.search };

  const [board, readyList, readyCount, viewCounts, riders, branches] = await Promise.all([
    view === "ready"
      ? null
      : readDispatchBoardPage({
          view,
          filters,
          page: query.page,
          limit: query.limit,
          // A sort the viewer picked replaces the view's own order.
          ...(query.sortBy === "createdAt" ? { order: query.sortOrder } : {}),
        }),
    view === "ready" ? fetchReadyConsignmentList(paging) : null,
    view === "ready" ? null : fetchReadyConsignmentList({ ...paging, page: 1, limit: 1 }).then((list) => list.total),
    view === "ready" ? countDispatchViews(filters) : null,
    fetchRiderOptions(),
    listDeliveryBranches(),
  ]);
  const total = board?.total ?? readyList?.total ?? 0;
  const counts = { ...(board?.counts ?? viewCounts!), ready: readyList?.total ?? readyCount ?? 0 };

  return (
    <DispatchBoard
      view={view}
      jobs={board?.items ?? []}
      ready={readyList?.items ?? []}
      pagination={{
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      }}
      counts={counts}
      order={view !== "ready" && oldestFirst(view) ? "asc" : "desc"}
      readAt={board?.readAt ?? 0}
      riders={riders}
      branches={branches}
      zones={settings.zones}
      mode={settings.mode}
      autoAssign={settings.autoAssign}
      searchRadiusKm={settings.searchRadiusKm}
      deliveryOn={settings.deliveryOn}
      canAssign={canAssign}
    />
  );
}

async function DispatchStats() {
  const stats = await fetchDispatchStats();

  const items: AdminStatsStripItem[] = [
    {
      title: "Needs attention",
      value: stats.attention,
      description: "Flagged, late, or an attempt failed",
      icon: <CircleAlert className="h-5 w-5" />,
      iconClassName: "text-rose-700 bg-rose-100",
    },
    {
      title: "Ready to dispatch",
      value: stats.ready,
      description: "Consignments with no job yet",
      icon: <PackagePlus className="h-5 w-5" />,
      iconClassName: "text-teal-700 bg-teal-100",
    },
    {
      title: "Waiting for a rider",
      value: stats.queue,
      description: "Jobs in the queue for matching",
      icon: <Clock3 className="h-5 w-5" />,
      iconClassName: "text-amber-700 bg-amber-100",
    },
    {
      title: "Out for delivery",
      value: stats.active,
      description: "Assigned or on the way",
      icon: <Truck className="h-5 w-5" />,
      iconClassName: "text-blue-700 bg-blue-100",
    },
    {
      title: "Delivered today",
      value: stats.deliveredToday,
      description: "Since midnight, store time",
      icon: <PackageCheck className="h-5 w-5" />,
      iconClassName: "text-green-700 bg-green-100",
    },
  ];

  return <AdminStatsStrip items={items} />;
}
