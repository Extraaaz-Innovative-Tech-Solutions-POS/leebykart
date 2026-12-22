import type { ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import type { VendorListBlock } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { Button } from "../button";
import { EdgeFade, RAIL } from "../edge-fade";
import { AppIcon } from "../icon";
import { PHONE_WIDTH } from "../layout";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";

type Vendor = VendorListBlock["vendors"][number];

/** A card takes about two thirds of the screen, so the next one shows at the edge. */
const CARD_WIDTH = Math.round(PHONE_WIDTH * 0.68);

/** The store's best sellers in a row that scrolls a card at a time. */
export async function VendorList({ block }: { block: VendorListBlock }) {
  const t = await getTranslations("admin.appPreview.vendor");
  if (block.vendors.length === 0) return null;

  return (
    <div className="flex flex-col gap-4">
      <BlockTitle title={block.title ?? t("topVendors")} />
      <div className="relative">
        <div className={`${RAIL} gap-3 px-4`}>
          {block.vendors.map((vendor) => (
            <VendorCard key={vendor.id} vendor={vendor} />
          ))}
        </div>
        <EdgeFade />
      </div>
    </div>
  );
}

/** The cover with the logo over its corner, the name, the seller's figures and "Go to Shop". */
async function VendorCard({ vendor }: { vendor: Vendor }) {
  const t = await getTranslations("admin.appPreview.vendor");
  const format = await getFormatter();

  return (
    <div className="shrink-0 overflow-hidden rounded-[16px] bg-(--ap-surface)" style={{ width: CARD_WIDTH }}>
      <div className="relative">
        <AppImage image={vendor.banner} size="card" aspectRatio={2.4} className="w-full bg-(--ap-surface-alt)" />
        <AppImage
          image={vendor.logo}
          size="thumb"
          contentFit="contain"
          className="absolute start-3 -bottom-6 size-12 rounded-full border-2 border-(--ap-surface) bg-(--ap-logo-tile)"
        />
      </div>
      <div className="flex flex-col gap-2.5 px-3 pt-8 pb-3">
        <div className="flex flex-col gap-1">
          <AppText variant="subheading" lines={1}>
            {vendor.name}
          </AppText>
          {vendor.tagline ? (
            <AppText variant="caption" lines={1}>
              {vendor.tagline}
            </AppText>
          ) : null}
        </div>
        <div className="flex flex-row rounded-[16px] bg-(--ap-background) py-2">
          {vendor.rating ? (
            <Stat label={t("rating")}>
              <div className="flex flex-row items-center gap-1">
                <AppIcon name="star" size={14} className="text-(--ap-rating)" filled />
                <AppText variant="label">
                  {format.number(vendor.rating.average, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                </AppText>
              </div>
            </Stat>
          ) : null}
          {vendor.unitsSold !== undefined ? (
            <Stat label={t("sold")}>
              <AppText variant="label">{format.number(vendor.unitsSold)}</AppText>
            </Stat>
          ) : null}
          {vendor.priceTier ? (
            <Stat label={t("priceLevel")}>
              <AppText variant="label">{vendor.priceTier}</AppText>
            </Stat>
          ) : null}
        </div>
        <Button label={t("goToShop")} size="sm" />
      </div>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center gap-0.5">
      {children}
      <AppText variant="caption">{label}</AppText>
    </div>
  );
}
