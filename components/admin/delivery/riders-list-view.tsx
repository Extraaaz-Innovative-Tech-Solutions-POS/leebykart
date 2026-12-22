import { Suspense, type ComponentProps } from "react";
import { Banknote, Bike, Coffee, PowerOff, Users } from "lucide-react";
import {
  AdminStatsStrip,
  AdminStatsStripSkeleton,
  type AdminStatsStripItem,
} from "@/components/admin/admin-stats-strip";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { RidersList } from "@/components/admin/delivery/riders-list";
import { parsePageQuery } from "@/lib/api/validate";
import { fetchRiderList, fetchRiderStats } from "@/lib/delivery/rider-list";
import { getStoreMoneyFormatter } from "@/lib/intl/server-currency";
import { RiderListQuerySchema, type RiderListQuery } from "@/lib/validations/list-query";

type SearchParams = { [key: string]: string | string[] | undefined };

/**
 * The riders table's shape for its skeletons (riders-list.tsx: four tabs,
 * eight data columns with the avatar; a row opens the rider), so loading.tsx
 * and the table's own boundary draw the same one.
 */
export const RIDERS_TABLE_SKELETON = {
  columns: 8,
  tabs: 4,
  selectable: false,
  rowActions: false,
} satisfies ComponentProps<typeof AdminListSkeleton>;

/**
 * The riders' route (/admin/riders), laid out as the products list is
 * (products-list-view.tsx): the figures and the table stream in on their own,
 * and the query string is the whole state of the table.
 */
export function RidersListView({
  canAdd,
  mayViewPay,
  searchParams,
}: {
  canAdd: boolean;
  mayViewPay: boolean;
  searchParams: SearchParams;
}) {
  const query = parsePageQuery(searchParams, RiderListQuerySchema);

  return (
    <div className="space-y-4">
      <Suspense fallback={<AdminStatsStripSkeleton items={5} />}>
        <RidersStats />
      </Suspense>

      <Suspense fallback={<AdminListSkeleton stats={0} {...RIDERS_TABLE_SKELETON} />}>
        <RidersTable query={query} canAdd={canAdd} mayViewPay={mayViewPay} />
      </Suspense>
    </div>
  );
}

async function RidersTable({
  query,
  canAdd,
  mayViewPay,
}: {
  query: RiderListQuery;
  canAdd: boolean;
  mayViewPay: boolean;
}) {
  const list = await fetchRiderList(query, { mayViewPay });

  return (
    <RidersList
      data={list.items}
      pagination={{ page: list.page, limit: list.limit, total: list.total, totalPages: list.totalPages }}
      canAdd={canAdd}
      mayViewPay={mayViewPay}
    />
  );
}

async function RidersStats() {
  const [stats, formatMoney] = await Promise.all([fetchRiderStats(), getStoreMoneyFormatter()]);

  const items: AdminStatsStripItem[] = [
    {
      title: "Riders",
      value: stats.total,
      description: "Everyone who delivers for you",
      icon: <Users className="h-5 w-5" />,
      iconClassName: "text-blue-700 bg-blue-100",
    },
    {
      title: "On duty",
      value: stats.onDuty,
      description: "Taking jobs now",
      icon: <Bike className="h-5 w-5" />,
      iconClassName: "text-green-700 bg-green-100",
    },
    {
      title: "Off duty",
      value: stats.offDuty,
      description: "Not taking jobs right now",
      icon: <Coffee className="h-5 w-5" />,
      iconClassName: "text-amber-700 bg-amber-100",
    },
    {
      title: "Switched off",
      value: stats.switchedOff,
      description: "Turned off by the store",
      icon: <PowerOff className="h-5 w-5" />,
      iconClassName: "text-rose-700 bg-rose-100",
    },
    {
      title: "Cash held",
      value: formatMoney(stats.cashHeld),
      description: "Cash on delivery not handed in yet",
      icon: <Banknote className="h-5 w-5" />,
      iconClassName: "text-violet-700 bg-violet-100",
    },
  ];

  return <AdminStatsStrip items={items} />;
}
