import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { RIDER_APPLICATIONS_TABLE_SKELETON } from "@/components/admin/delivery/rider-applications-list-view";

// The queue's five-cell strip and table, the same skeleton the page's own
// Suspense boundaries draw (rider-applications-list-view.tsx). In the (list)
// group so an application's review page never flashes it.
export default function AdminRiderApplicationsLoading() {
  return <AdminListSkeleton stats={5} {...RIDER_APPLICATIONS_TABLE_SKELETON} />;
}
