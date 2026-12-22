import type { SellerInviteBlock } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { Button } from "../button";
import { AppText } from "../text";

/** The invitation to sell on the store: its heading, its button and its picture. */
export function SellerInvite({ block }: { block: SellerInviteBlock }) {
  return (
    <div className="px-4">
      <div className="flex flex-col gap-5 overflow-hidden rounded-[24px] bg-(--ap-surface) px-5 pt-6 pb-5">
        <AppText variant="display" role="heading">
          {block.title}
        </AppText>
        <Button label={block.cta.label} className="self-start" />
        {block.image ? (
          <AppImage
            image={block.image}
            size="full"
            aspectRatio={1.9}
            className="-mx-5 -mb-5 bg-transparent"
          />
        ) : null}
      </div>
    </div>
  );
}
