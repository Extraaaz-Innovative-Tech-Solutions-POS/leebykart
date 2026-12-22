import { Suspense, type ComponentProps } from "react";
import { BadgeCheck, CircleAlert, Clock3, Inbox, Wallet } from "lucide-react";
import {
  AdminStatsStrip,
  AdminStatsStripSkeleton,
  type AdminStatsStripItem,
} from "@/components/admin/admin-stats-strip";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { RiderPayouts } from "@/components/admin/delivery/rider-payouts";
import { parsePageQuery } from "@/lib/api/validate";
import { fetchRiderOptions } from "@/lib/delivery/rider-list";
import { fetchRiderPayoutList, fetchRiderPayoutStats } from "@/lib/delivery/rider-payout-list";
import { getStoreMoneyFormatter } from "@/lib/intl/server-currency";
import { RiderPayoutListQuerySchema, type RiderPayoutListQuery } from "@/lib/validations/list-query";

type SearchParams = { [key: string]: string | string[] | undefined };

/**
 * The payouts table's shape for its skeletons (rider-payouts.tsx: six tabs,
 * five data columns, Guarantees paid above the table), so loading.tsx and the
 * table's own boundary draw the same one.
 */
export const RIDER_PAYOUTS_TABLE_SKELETON = {
  columns: 5,
  tabs: 6,
  selectable: false,
  thumbnail: false,
} satisfies ComponentProps<typeof AdminListSkeleton>;

/**
 * The rider payouts' route (/admin/rider-payouts), laid out as the products
 * list is (products-list-view.tsx): the figures and the table stream in on
 * their own, and the query string is the whole state of the table.
 */
export function RiderPayoutsListView({
  canPay,
  searchParams,
}: {
  canPay: boolean;
  searchParams: SearchParams;
}) {
  const query = parsePageQuery(searchParams, RiderPayoutListQuerySchema);

  return (
    <div className="space-y-4">
      <Suspense fallback={<AdminStatsStripSkeleton items={5} />}>
        <RiderPayoutsStats />
      </Suspense>

      <Suspense fallback={<AdminListSkeleton stats={0} {...RIDER_PAYOUTS_TABLE_SKELETON} />}>
        <RiderPayoutsTable query={query} canPay={canPay} />
      </Suspense>
    </div>
  );
}

async function RiderPayoutsTable({ query, canPay }: { query: RiderPayoutListQuery; canPay: boolean }) {
  const [list, riders] = await Promise.all([fetchRiderPayoutList(query), fetchRiderOptions()]);

  return (
    <RiderPayouts
      data={list.items}
      pagination={{ page: list.page, limit: list.limit, total: list.total, totalPages: list.totalPages }}
      riders={riders}
      canPay={canPay}
    />
  );
}

async function RiderPayoutsStats() {
  const [stats, formatMoney] = await Promise.all([fetchRiderPayoutStats(), getStoreMoneyFormatter()]);

  const items: AdminStatsStripItem[] = [
    {
      title: "Requests",
      value: stats.requests,
      description: "Riders asking to be paid",
      icon: <Inbox className="h-5 w-5" />,
      iconClassName: "text-amber-700 bg-amber-100",
    },
    {
      title: "Waiting to be paid",
      value: formatMoney(stats.waitingAmount),
      description: "Approved, not sent yet",
      icon: <Clock3 className="h-5 w-5" />,
      iconClassName: "text-blue-700 bg-blue-100",
    },
    {
      title: "Paid this month",
      value: formatMoney(stats.paidThisMonth),
      description: "Recorded as paid since the 1st",
      icon: <BadgeCheck className="h-5 w-5" />,
      iconClassName: "text-green-700 bg-green-100",
    },
    {
      title: "Did not arrive",
      value: stats.didNotArrive,
      description: "Back in the riders' earnings",
      icon: <CircleAlert className="h-5 w-5" />,
      iconClassName: "text-rose-700 bg-rose-100",
    },
    {
      title: "Owed to riders",
      value: formatMoney(stats.owedToRiders),
      description: "Earned and not paid out yet",
      icon: <Wallet className="h-5 w-5" />,
      iconClassName: "text-violet-700 bg-violet-100",
    },
  ];

  return <AdminStatsStrip items={items} />;
}
