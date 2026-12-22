import { getFormatter } from "next-intl/server";
import type { Rating } from "@/contracts/mobile/shop/v1/catalog";
import { cn } from "@/lib/utils";
import { AppIcon } from "./icon";
import { AppText } from "./text";

const STARS = 5;

/** How full each of the five stars is, from 0 to 1, in quarter steps. */
export function starFills(average: number): number[] {
  const clamped = Number.isFinite(average) ? Math.min(Math.max(average, 0), STARS) : 0;
  const quarters = Math.round(clamped * 4);
  return Array.from({ length: STARS }, (_, index) => Math.min(Math.max(quarters - index * 4, 0), 4) / 4);
}

/** The rating on cards: one full star and the average. */
export async function CompactRating({ rating, size = "md" }: { rating: Rating; size?: "sm" | "md" }) {
  const format = await getFormatter();
  const small = size === "sm";

  return (
    <div className="flex shrink-0 flex-row items-center gap-1">
      <AppIcon name="star" size={small ? 11 : 14} className="text-(--ap-rating)" filled />
      <AppText variant="caption" className={cn("font-semibold", small && "text-[10px] leading-[13px]")}>
        {format.number(rating.average, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
      </AppText>
    </div>
  );
}
