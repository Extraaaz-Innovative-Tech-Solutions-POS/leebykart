import { Suspense } from "react";
import { OrdersScreen } from "@/components/seller/screens/orders";

export const metadata = { title: "Orders" };

export default function SellerOrdersPage() {
  return (
    <Suspense>
      <OrdersScreen />
    </Suspense>
  );
}
