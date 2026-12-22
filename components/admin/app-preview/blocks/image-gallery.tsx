import type { ImageGalleryBlock } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { RAIL } from "../edge-fade";
import { BlockTitle } from "./block-title";

/** A row of square pictures that scrolls sideways. */
export function ImageGallery({ block }: { block: ImageGalleryBlock }) {
  if (block.images.length === 0) return null;

  return (
    <div>
      {block.title ? <BlockTitle title={block.title} /> : null}
      <div className={`${RAIL} gap-3 px-4 ${block.title ? "mt-3" : ""}`}>
        {block.images.map((item) => (
          <AppImage key={item.id} image={item.image} size="card" aspectRatio={1} className="w-36 shrink-0 rounded-[16px]" />
        ))}
      </div>
    </div>
  );
}
