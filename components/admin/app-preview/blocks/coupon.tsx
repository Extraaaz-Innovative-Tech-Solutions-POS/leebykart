import { getTranslations } from "next-intl/server";
import type { CouponBlock } from "@/contracts/mobile/shop/v1/home";
import { cn } from "@/lib/utils";
import { AppImage } from "../app-image";
import { AppIcon } from "../icon";
import { previewNow } from "../layout";
import { AppText } from "../text";
import { PaintBox } from "./countdown";

/** A discount code and the button that copies it. Nothing once the discount has ended. */
export async function Coupon({ block }: { block: CouponBlock }) {
  const ended = block.endsAt !== undefined && Date.parse(block.endsAt) <= previewNow();
  return ended ? null : <CouponCard block={block} />;
}

async function CouponCard({ block }: { block: CouponBlock }) {
  const t = await getTranslations("admin.appPreview.coupon");

  // On the store's picture, darkened as the store asks, the copy is light, as on the website.
  const onPicture = Boolean(block.image);
  const ink = onPicture ? "text-(--ap-on-scrim)" : undefined;
  const soft = cn(ink, onPicture && "opacity-80");
  const condition = [block.condition, block.endsOn].filter(Boolean).join(" · ");

  return (
    <PaintBox
      paint={onPicture ? undefined : block.background}
      className={cn("mx-4 rounded-[16px]", onPicture ? "bg-(--ap-scrim)" : "border border-(--ap-border)")}
    >
      {block.image ? (
        <>
          <AppImage image={block.image} size="full" className="absolute inset-0 bg-transparent" />
          <div
            className="absolute inset-0 bg-(--ap-scrim)"
            style={{ opacity: block.background?.overlay ?? 0.6 }}
          />
        </>
      ) : null}

      <div className="relative flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-1">
          <AppText variant="display" className={ink}>
            {block.offer}
          </AppText>
          {condition ? (
            <AppText variant="caption" className={soft}>
              {condition}
            </AppText>
          ) : null}
        </div>

        <div className="flex flex-row items-center gap-3">
          <div
            className={cn(
              "flex min-h-11 flex-1 flex-row items-center gap-2 rounded-[14px] border border-dashed px-3",
              onPicture ? "border-(--ap-on-scrim)" : "border-(--ap-foreground)",
            )}
          >
            <AppText variant="label" lines={1} className={cn("shrink", ink)}>
              {block.code}
            </AppText>
            <AppIcon name="copy" size={16} className={onPicture ? "text-(--ap-on-scrim)" : "text-(--ap-muted)"} />
            <AppText variant="caption" lines={1} className={soft}>
              {t("copy")}
            </AppText>
          </div>
          {block.cta?.href ? (
            <div
              className={cn(
                "flex min-h-11 items-center justify-center rounded-[14px] px-5",
                onPicture ? "bg-(--ap-on-scrim)" : "bg-(--ap-primary)",
              )}
            >
              <AppText variant="label" className={onPicture ? "text-(--ap-scrim)" : "text-(--ap-primary-foreground)"}>
                {block.cta.label}
              </AppText>
            </div>
          ) : null}
        </div>
      </div>
    </PaintBox>
  );
}
