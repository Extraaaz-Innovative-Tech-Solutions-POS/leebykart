import type { SlideshowBlock } from "@/contracts/mobile/shop/v1/home";
import { CategoryChips, type AppPreviewCategory } from "../category-chips";
import { HeroCarousel } from "../hero-carousel";

/**
 * The store's hero: its departments as chips when it carries them, then one
 * carousel of every slide in the block — on a phone a website grid of frames
 * joins the one carousel, in the grid's reading order.
 */
export function Slideshow({
  block,
  categories,
}: {
  block: SlideshowBlock;
  categories: AppPreviewCategory[];
}) {
  const frames = block.rows?.flatMap((row) => row.columns.flat()) ?? [];
  const slides = frames.length > 0 ? frames.flatMap((frame) => frame.slides) : block.slides;

  return (
    <div className="flex flex-col gap-6">
      {block.showsCategories ? <CategoryChips categories={categories} /> : null}
      {slides.length > 0 ? (
        <HeroCarousel slides={slides} aspectRatio={block.aspectRatio} />
      ) : null}
    </div>
  );
}
