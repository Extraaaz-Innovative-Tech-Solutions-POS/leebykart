import { Suspense } from "react";
import { ProductsScreen } from "@/components/seller/screens/products";

export const metadata = { title: "My products" };

export default function SellerProductsPage() {
  return (
    <Suspense>
      <ProductsScreen />
    </Suspense>
  );
}
