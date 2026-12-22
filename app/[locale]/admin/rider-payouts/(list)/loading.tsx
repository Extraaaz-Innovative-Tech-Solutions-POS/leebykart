import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { RIDER_PAYOUTS_TABLE_SKELETON } from "@/components/admin/delivery/rider-payouts-list-view";

// The payouts' five-cell strip and table, the same skeleton the page's own
// Suspense boundaries draw (rider-payouts-list-view.tsx). In the (list) group
// so the guarantees report never flashes it.
export default function AdminRiderPayoutsLoading() {
  return <AdminListSkeleton stats={5} {...RIDER_PAYOUTS_TABLE_SKELETON} />;
}
