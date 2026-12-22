import type { ProductCard as ProductCardData } from "@/contracts/mobile/shop/v1/catalog";
import { cn } from "@/lib/utils";
import { EdgeFade, RAIL } from "../edge-fade";
import { ProductCard } from "../product-card";

/** A row of product cards that scrolls sideways: the rail, the tabs and the paid rail draw theirs in it. */
export function ProductStrip({
  products,
  contentClassName = "px-4",
}: {
  products: ProductCardData[];
  contentClassName?: string;
}) {
  return (
    <div className="relative">
      <div className={cn(RAIL, "gap-3", contentClassName)}>
        {products.map((product) => (
          <ProductCard key={product.id} product={product} variant="plain" className="w-[140px] shrink-0" />
        ))}
      </div>
      <EdgeFade />
    </div>
  );
}
