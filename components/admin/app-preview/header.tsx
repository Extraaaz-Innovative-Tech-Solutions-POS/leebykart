import { getTranslations } from "next-intl/server";
import type { ImageSet } from "@/contracts/mobile/shop/v1/common";
import { AppImage } from "./app-image";
import { AppIcon } from "./icon";
import type { AppPreviewMode } from "./tokens";
import { AppText } from "./text";

export interface AppPreviewStore {
  name: string;
  logo?: ImageSet;
  logoDark?: ImageSet;
  wishlist: boolean;
}

/**
 * The top of Home as the app draws it (src/features/home/header.tsx): the
 * store's logo, the wishlist and the cart, then the search field and the
 * button to the categories. Fixed in the app, so fixed here.
 */
export async function HomeHeader({ store, mode }: { store: AppPreviewStore; mode: AppPreviewMode }) {
  const t = await getTranslations("admin.appPreview.home");
  const logo = mode === "dark" ? (store.logoDark ?? store.logo) : store.logo;

  return (
    <div className="flex flex-col gap-4 px-4">
      <div className="flex flex-row items-center gap-1">
        <div className="flex-1">
          {/* The store's logos are wordmarks: the name is written only when there is no logo. */}
          {logo ? (
            <AppImage image={logo} size="thumb" contentFit="contain" className="h-8 w-28 bg-transparent" />
          ) : (
            <AppText variant="display" lines={1}>
              {store.name}
            </AppText>
          )}
        </div>
        {store.wishlist ? (
          <div className="flex size-11 items-center justify-center">
            <AppIcon name="heart" size={24} />
          </div>
        ) : null}
        <div className="relative flex size-11 items-center justify-center">
          <AppIcon name="cart" size={24} />
        </div>
      </div>
      <div className="flex flex-row items-center gap-3">
        <div className="flex h-[46px] flex-1 flex-row items-center gap-2 rounded-full bg-(--ap-field) ps-5 pe-3.5">
          <AppText lines={1} className="flex-1 text-(--ap-muted)">
            {t("search")}
          </AppText>
          <AppIcon name="search" size={22} />
        </div>
        <div className="flex h-[46px] w-[52px] items-center justify-center rounded-full bg-(--ap-surface)">
          <AppIcon name="list" size={22} />
        </div>
      </div>
    </div>
  );
}
