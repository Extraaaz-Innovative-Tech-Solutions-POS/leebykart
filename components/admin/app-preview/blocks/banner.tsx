import type { BannerBlock } from "@/contracts/mobile/shop/v1/home";
import { GUTTER_WIDTH } from "../layout";
import { Slide } from "../slide";

/** One slide across the page's width, in the gutter. */
export function Banner({ block }: { block: BannerBlock }) {
  return (
    <div className="px-4">
      <div className="flex flex-col" style={{ aspectRatio: block.aspectRatio }}>
        <Slide slide={block} width={GUTTER_WIDTH} className="flex-1" />
      </div>
    </div>
  );
}
