import type { FaqBlock } from "@/contracts/mobile/shop/v1/home";
import { AppIcon } from "../icon";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";

/** Questions as rows, every answer closed, as the phone opens. */
export function Faq({ block }: { block: FaqBlock }) {
  return (
    <div className="flex flex-col gap-3">
      {block.title ? <BlockTitle title={block.title} /> : null}
      <div className="mx-4 overflow-hidden rounded-[16px] bg-(--ap-surface)">
        {block.items.map((item, index) => (
          <div key={item.id}>
            {index > 0 ? <div className="h-px w-full bg-(--ap-border)" /> : null}
            <div className="flex min-h-11 flex-row items-center justify-between gap-3 px-4 py-3">
              <AppText variant="subheading" className="flex-1">
                {item.question}
              </AppText>
              <AppIcon name="chevron-down" size={20} className="text-(--ap-muted)" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
