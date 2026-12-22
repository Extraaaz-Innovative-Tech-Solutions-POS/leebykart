import type { ImageTextBlock } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { Button } from "../button";
import { RichText } from "../rich-text";
import { AppText } from "../text";

/**
 * A picture and formatted text, stacked as on a phone: the picture first
 * unless the block says END.
 */
export function ImageText({ block }: { block: ImageTextBlock }) {
  const picture = block.image ? (
    <AppImage image={block.image} size="card" aspectRatio={4 / 3} className="w-full rounded-[16px]" />
  ) : null;

  const copy = (
    <div className="flex flex-col gap-3">
      {block.heading ? (
        <AppText variant="heading" role="heading">
          {block.heading}
        </AppText>
      ) : null}
      {block.html ? <RichText html={block.html} /> : null}
      {block.cta && block.cta.href ? <Button label={block.cta.label} className="self-start" /> : null}
    </div>
  );

  const pictureFirst = block.imagePosition !== "END";

  return (
    <div className="flex flex-col gap-4 px-4">
      {pictureFirst ? picture : copy}
      {pictureFirst ? copy : picture}
    </div>
  );
}
