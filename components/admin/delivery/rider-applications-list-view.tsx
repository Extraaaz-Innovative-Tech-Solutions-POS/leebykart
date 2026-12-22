import { Suspense, type ComponentProps } from "react";
import { BadgeCheck, Clock3, FilePen, Send, UserX } from "lucide-react";
import {
  AdminStatsStrip,
  AdminStatsStripSkeleton,
  type AdminStatsStripItem,
} from "@/components/admin/admin-stats-strip";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { ApplicationsQueue } from "@/components/admin/delivery/applications-queue";
import { parsePageQuery } from "@/lib/api/validate";
import {
  fetchRiderApplicationList,
  fetchRiderApplicationStats,
  fetchRiderInviteList,
} from "@/lib/delivery/rider-application-list";
import {
  RiderApplicationListQuerySchema,
  type RiderApplicationListQuery,
} from "@/lib/validations/list-query";

type SearchParams = { [key: string]: string | string[] | undefined };

/**
 * The queue's shape for its skeletons (applications-queue.tsx: seven tabs,
 * six data columns with the avatar; a row opens the review), so loading.tsx
 * and the table's own boundary draw the same one.
 */
export const RIDER_APPLICATIONS_TABLE_SKELETON = {
  columns: 6,
  tabs: 7,
  selectable: false,
  rowActions: false,
} satisfies ComponentProps<typeof AdminListSkeleton>;

/**
 * The rider applications' route (/admin/rider-applications), laid out as the
 * products list is (products-list-view.tsx): the figures and the queue stream
 * in on their own, and the query string is the whole state of the queue.
 */
export function RiderApplicationsListView({
  canInvite,
  searchParams,
}: {
  canInvite: boolean;
  searchParams: SearchParams;
}) {
  const query = parsePageQuery(searchParams, RiderApplicationListQuerySchema);

  return (
    <div className="space-y-4">
      <Suspense fallback={<AdminStatsStripSkeleton items={5} />}>
        <RiderApplicationsStats />
      </Suspense>

      <Suspense fallback={<AdminListSkeleton stats={0} {...RIDER_APPLICATIONS_TABLE_SKELETON} />}>
        <RiderApplicationsTable query={query} canInvite={canInvite} />
      </Suspense>
    </div>
  );
}

async function RiderApplicationsTable({
  query,
  canInvite,
}: {
  query: RiderApplicationListQuery;
  canInvite: boolean;
}) {
  const view = query.status ?? "waiting";
  const [applications, invites] = await Promise.all([
    view === "invitations" ? null : fetchRiderApplicationList(query),
    view === "invitations" ? fetchRiderInviteList(query) : null,
  ]);
  const list = applications ?? invites!;

  return (
    <ApplicationsQueue
      view={view}
      applications={applications?.items ?? []}
      invites={invites?.items ?? []}
      pagination={{ page: list.page, limit: list.limit, total: list.total, totalPages: list.totalPages }}
      canInvite={canInvite}
    />
  );
}

async function RiderApplicationsStats() {
  const stats = await fetchRiderApplicationStats();

  const items: AdminStatsStripItem[] = [
    {
      title: "Waiting for review",
      value: stats.waitingForReview,
      description: "Sent in, not decided yet",
      icon: <Clock3 className="h-5 w-5" />,
      iconClassName: "text-amber-700 bg-amber-100",
    },
    {
      title: "Changes needed",
      value: stats.changesNeeded,
      description: "With the applicant to fix",
      icon: <FilePen className="h-5 w-5" />,
      iconClassName: "text-orange-700 bg-orange-100",
    },
    {
      title: "Approved",
      value: stats.approved,
      description: "Now riding for you",
      icon: <BadgeCheck className="h-5 w-5" />,
      iconClassName: "text-green-700 bg-green-100",
    },
    {
      title: "Rejected",
      value: stats.rejected,
      description: "Turned down",
      icon: <UserX className="h-5 w-5" />,
      iconClassName: "text-rose-700 bg-rose-100",
    },
    {
      title: "Invitations waiting",
      value: stats.invitesWaiting,
      description: "Sent, not used yet",
      icon: <Send className="h-5 w-5" />,
      iconClassName: "text-blue-700 bg-blue-100",
    },
  ];

  return <AdminStatsStrip items={items} />;
}
