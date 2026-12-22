import type { ImageSet } from "@/contracts/mobile/shop/v1/common";
import { Chip } from "./chip";
import { EdgeFade, RAIL } from "./edge-fade";

/** A top-level department as the Categories tab lists it. */
export interface AppPreviewCategory {
  id: string;
  name: string;
  image?: ImageSet;
}

/** The store's top-level departments as picture chips, the first in ink. */
export function CategoryChips({ categories }: { categories: AppPreviewCategory[] }) {
  if (categories.length === 0) return null;

  return (
    <div className="relative">
      <div className={`${RAIL} gap-2 px-4`}>
        {categories.map((category, index) => (
          <Chip key={category.id} kind="picture" ink={index === 0} label={category.name} image={category.image} />
        ))}
      </div>
      <EdgeFade />
    </div>
  );
}
