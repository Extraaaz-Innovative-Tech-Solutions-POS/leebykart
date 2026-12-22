import type { ProductRailBlock } from "@/contracts/mobile/shop/v1/home";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";
import { ProductStrip } from "./product-strip";

export async function ProductRail({ block }: { block: ProductRailBlock }) {
  if (block.products.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {block.title ? (
        <div className="flex flex-col gap-1">
          <BlockTitle title={block.title} viewAll={Boolean(block.href)} />
          {block.subtitle ? (
            <AppText variant="caption" className="px-4">
              {block.subtitle}
            </AppText>
          ) : null}
        </div>
      ) : null}
      <ProductStrip products={block.products} />
    </div>
  );
}
