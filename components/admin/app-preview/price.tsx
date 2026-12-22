import { getTranslations } from "next-intl/server";
import type { Money } from "@/contracts/mobile/shop/v1/common";
import { cn } from "@/lib/utils";
import { AppText } from "./text";

const SIZES = {
  /** The mini cards of the home showcase panels, three across a phone. */
  sm: { price: "price", className: "text-[10px] leading-[14px]", compareAt: "caption" },
  /** Cards and lines. */
  md: { price: "price", className: undefined, compareAt: "caption" },
  /** The grid card, two across a phone. */
  card: { price: "price", className: "text-[17px] leading-[22px]", compareAt: "caption" },
} as const;

interface PriceProps {
  price?: Money;
  compareAt?: Money;
  from?: boolean;
  onRequest?: boolean;
  size?: keyof typeof SIZES;
  className?: string;
}

/** A price exactly as the store formatted it, with the compare-at price struck through. */
export async function Price({
  price,
  compareAt,
  from = false,
  onRequest = false,
  size = "md",
  className,
}: PriceProps) {
  const t = await getTranslations("admin.appPreview.catalog");
  const styles = SIZES[size];

  if (!price) {
    return onRequest ? (
      <AppText variant={styles.price} className={cn("font-semibold text-(--ap-muted)", styles.className)}>
        {t("priceOnRequest")}
      </AppText>
    ) : null;
  }

  const current = from && !compareAt ? t("from", { price: price.formatted }) : price.formatted;

  return (
    <div className={cn("flex flex-row flex-wrap items-center gap-x-2 gap-y-1", className)}>
      <AppText variant={styles.price} className={styles.className}>
        {current}
      </AppText>
      {compareAt ? (
        <AppText
          variant={styles.compareAt}
          className={cn("text-(--ap-muted) line-through", size === "sm" && styles.className)}
        >
          {compareAt.formatted}
        </AppText>
      ) : null}
    </div>
  );
}
