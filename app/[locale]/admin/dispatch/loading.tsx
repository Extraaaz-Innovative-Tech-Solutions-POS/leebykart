import { DispatchListSkeleton } from "@/components/admin/delivery/dispatch-list-view";

// The board's strip, table and map, the same skeleton its own Suspense
// boundaries draw (dispatch-list-view.tsx).
export default function AdminDispatchLoading() {
  return <DispatchListSkeleton />;
}
