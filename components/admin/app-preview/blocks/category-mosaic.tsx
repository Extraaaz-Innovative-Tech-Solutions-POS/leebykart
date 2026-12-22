import type { CategoryMosaicBlock, CategoryTile } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";

// The large tile and the four small ones beside it.
const SMALL_TILES = 4;

function Tile({ category }: { category: CategoryTile }) {
  return (
    <div className="relative size-full overflow-hidden rounded-[16px] bg-(--ap-surface)">
      <AppImage image={category.image} size="card" className="absolute inset-0" />
      <div className="absolute inset-x-0 bottom-0 bg-(--ap-scrim)/40 px-3 py-2">
        <AppText variant="label" lines={2} className="text-(--ap-on-scrim)">
          {category.name}
        </AppText>
      </div>
    </div>
  );
}

/** A bento of the store's categories: the first large, the rest beside it. */
export async function CategoryMosaic({ block }: { block: CategoryMosaicBlock }) {
  const [first, ...rest] = block.categories;
  if (!first) return null;

  return (
    <div className="flex flex-col gap-4">
      {block.title ? <BlockTitle title={block.title} /> : null}
      <div className="flex h-80 flex-row gap-2 px-4">
        <div className="flex-1">
          <Tile category={first} />
        </div>
        {rest.length > 0 ? (
          <div className="flex flex-1 flex-row flex-wrap content-start gap-2">
            {rest.slice(0, SMALL_TILES).map((category) => (
              <div key={category.id} className="h-39 w-[calc(50%-4px)]">
                <Tile category={category} />
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
