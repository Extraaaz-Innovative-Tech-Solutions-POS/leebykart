import type { LookBlock } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { RAIL } from "../edge-fade";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";

/**
 * One styled outfit: its picture, and the pieces in it as tags in a row
 * under the picture.
 */
export function Look({ block }: { block: LookBlock }) {
  return (
    <div className="flex flex-col gap-3">
      {block.title ? <BlockTitle title={block.title} /> : null}
      {block.subtitle ? (
        <AppText variant="caption" className="px-4">
          {block.subtitle}
        </AppText>
      ) : null}
      <div className="mx-4">
        <AppImage image={block.image} size="full" aspectRatio={4 / 5} className="w-full rounded-[16px]" />
      </div>
      {block.products.length > 0 ? (
        <div className={`${RAIL} gap-2 px-4`}>
          {block.products.map((product) => (
            <div
              key={product.id}
              className="flex min-h-11 w-50 shrink-0 flex-row items-center gap-2 rounded-[16px] border border-(--ap-border) bg-(--ap-surface) p-2"
            >
              <AppImage image={product.image} size="thumb" className="size-12 shrink-0 rounded-[14px]" />
              <div className="flex min-w-0 flex-1 flex-col">
                <AppText variant="product" lines={1}>
                  {product.name}
                </AppText>
                {product.price ? <AppText variant="caption">{product.price.formatted}</AppText> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
