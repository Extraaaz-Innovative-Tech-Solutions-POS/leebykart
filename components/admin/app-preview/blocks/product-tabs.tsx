import { getTranslations } from "next-intl/server";
import type { ProductTabsBlock } from "@/contracts/mobile/shop/v1/home";
import { Chip } from "../chip";
import { EdgeFade, RAIL } from "../edge-fade";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";
import { ProductStrip } from "./product-strip";

/** Tabs over a row of products, the first tab chosen, as the phone opens. */
export async function ProductTabs({ block }: { block: ProductTabsBlock }) {
  const t = await getTranslations("admin.appPreview.catalog");
  const active = block.tabs[0];
  if (!active) return null;

  return (
    <div className="flex flex-col gap-3">
      {block.title ? <BlockTitle title={block.title} /> : null}
      <div className="relative">
        <div className={`${RAIL} gap-2 px-4`}>
          {block.tabs.map((tab) => (
            <Chip key={tab.id} label={tab.label} selected={tab.id === active.id} />
          ))}
        </div>
        <EdgeFade />
      </div>
      {active.products.length > 0 ? (
        <ProductStrip products={active.products} />
      ) : (
        <AppText variant="caption" className="px-4">
          {t("empty")}
        </AppText>
      )}
    </div>
  );
}
