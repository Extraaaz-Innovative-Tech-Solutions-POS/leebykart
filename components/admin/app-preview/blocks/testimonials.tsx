import type { TestimonialsBlock } from "@/contracts/mobile/shop/v1/home";
import { cn } from "@/lib/utils";
import { EdgeFade, RAIL } from "../edge-fade";
import { AppIcon } from "../icon";
import { starFills } from "../rating";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";

/** What customers wrote in their reviews, as quote cards in a row that scrolls. */
export function Testimonials({ block }: { block: TestimonialsBlock }) {
  if (block.testimonials.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {block.title ? <BlockTitle title={block.title} /> : null}
      <div className="relative">
        <div className={`${RAIL} gap-3 px-4`}>
          {block.testimonials.map((item) => (
            <div
              key={item.id}
              className="flex w-70 shrink-0 flex-col gap-2 rounded-[16px] border border-(--ap-border) bg-(--ap-surface) p-4"
            >
              <div className="flex flex-row gap-0.5">
                {starFills(item.rating).map((fill, index) => (
                  <AppIcon
                    key={index}
                    name="star"
                    size={16}
                    className={cn(fill >= 0.5 ? "text-(--ap-rating)" : "text-(--ap-border)")}
                    filled
                  />
                ))}
              </div>
              {item.title ? <AppText variant="product">{item.title}</AppText> : null}
              <AppText lines={6}>{item.comment}</AppText>
              {item.reviewerName ? (
                <AppText variant="label" className="text-(--ap-muted)">
                  {item.reviewerName}
                </AppText>
              ) : null}
            </div>
          ))}
        </div>
        <EdgeFade />
      </div>
    </div>
  );
}
