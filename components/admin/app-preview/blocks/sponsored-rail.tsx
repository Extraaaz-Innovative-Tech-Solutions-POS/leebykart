import type { SponsoredRailBlock } from "@/contracts/mobile/shop/v1/home";
import { BlockTitle } from "./block-title";
import { ProductStrip } from "./product-strip";

/** The paid shelf: every card carries its own "Sponsored" label. */
export async function SponsoredRail({ block }: { block: SponsoredRailBlock }) {
  if (block.products.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      <BlockTitle title={block.title} />
      <ProductStrip products={block.products} />
    </div>
  );
}
