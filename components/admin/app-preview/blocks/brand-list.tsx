import { getTranslations } from "next-intl/server";
import type { BrandListBlock } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { EdgeFade, RAIL } from "../edge-fade";
import { BlockTitle } from "./block-title";

/**
 * The store's brands in a row that scrolls, as white tiles with the logo
 * alone, under the app's own title — the block has none.
 */
export async function BrandList({ block }: { block: BrandListBlock }) {
  const t = await getTranslations("admin.appPreview.home");

  return (
    <div className="flex flex-col gap-4">
      <BlockTitle title={t("topBrands")} />
      <div className="relative">
        <div className={`${RAIL} gap-2.5 px-4`}>
          {block.brands.map((brand) => (
            <div
              key={brand.id}
              className="flex h-[66px] w-[104px] shrink-0 items-center justify-center rounded-[16px] bg-(--ap-logo-tile)"
            >
              <AppImage image={brand.logo} size="thumb" contentFit="contain" className="size-16 bg-transparent" />
            </div>
          ))}
        </div>
        <EdgeFade />
      </div>
    </div>
  );
}
