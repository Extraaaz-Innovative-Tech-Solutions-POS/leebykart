import type { CategoryListBlock } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";

// Four a row, two rows; the Categories tab has the rest.
const SHOWN = 8;

/** The store's categories as a grid of icons, whatever layout the website uses. */
export async function CategoryList({ block }: { block: CategoryListBlock }) {
  return (
    <div className="flex flex-col gap-6">
      {block.title ? <BlockTitle title={block.title} /> : null}
      <div className="flex flex-row flex-wrap gap-y-6 px-3">
        {block.categories.slice(0, SHOWN).map((category) => (
          <div key={category.id} className="flex w-1/4 flex-col items-center gap-2 px-1">
            <AppImage
              image={category.image}
              size="thumb"
              contentFit="contain"
              className="size-14 rounded-[16px] bg-(--ap-background)"
            />
            <AppText variant="chip" lines={2} className="text-center text-balance">
              {category.name}
            </AppText>
          </div>
        ))}
      </div>
    </div>
  );
}
