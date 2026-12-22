import type { LookListBlock } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { EdgeFade, RAIL } from "../edge-fade";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";

/** A row of looks as pictures that scroll sideways. */
export function LookList({ block }: { block: LookListBlock }) {
  if (block.looks.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {block.title ? <BlockTitle title={block.title} /> : null}
      <div className="relative">
        <div className={`${RAIL} gap-3 px-4`}>
          {block.looks.map((look) => (
            <div key={look.id} className="flex w-45 shrink-0 flex-col gap-2">
              <AppImage
                image={look.image}
                size="card"
                aspectRatio={block.aspectRatio}
                className="w-full rounded-[16px]"
              />
              <AppText variant="product" lines={2}>
                {look.title}
              </AppText>
            </div>
          ))}
        </div>
        <EdgeFade />
      </div>
    </div>
  );
}
