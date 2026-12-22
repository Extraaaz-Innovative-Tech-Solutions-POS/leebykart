import type { BenefitsBlock } from "@/contracts/mobile/shop/v1/home";
import { AppIcon, type IconName } from "../icon";
import { AppText } from "../text";

/** An icon the app does not know (the store may add some) draws a plain check. */
const ICONS: Partial<Record<string, IconName>> = {
  TRUCK: "truck",
  SHIELD: "shield",
  RETURNS: "return",
  SUPPORT: "chat",
  WALLET: "wallet",
  DISCOUNT: "percent",
  GIFT: "package",
};

/** The store's promises as rows: an icon, the promise, and its detail when there is one. */
export function Benefits({ block }: { block: BenefitsBlock }) {
  return (
    <div className="mx-4 flex flex-col gap-4 rounded-[16px] bg-(--ap-surface) p-4">
      {block.items.map((item) => (
        <div key={item.id} className="flex flex-row items-center gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-(--ap-background)">
            <AppIcon name={ICONS[item.icon] ?? "check-circle"} size={22} className="text-(--ap-primary)" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <AppText variant="subheading">{item.title}</AppText>
            {item.text ? <AppText variant="caption">{item.text}</AppText> : null}
          </div>
        </div>
      ))}
    </div>
  );
}
