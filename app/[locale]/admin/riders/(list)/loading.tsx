import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { RIDERS_TABLE_SKELETON } from "@/components/admin/delivery/riders-list-view";

// The riders' five-cell strip and table, the same skeleton the page's own
// Suspense boundaries draw (riders-list-view.tsx). In the (list) group so a
// rider's own page never flashes it.
export default function AdminRidersLoading() {
  return <AdminListSkeleton stats={5} {...RIDERS_TABLE_SKELETON} />;
}
