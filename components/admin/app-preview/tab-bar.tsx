import { getTranslations } from "next-intl/server";
import { type AppTabDestination, DEFAULT_APP_TABS } from "@/lib/app-storefront/navigation";
import { AppIcon, type IconName } from "./icon";
import { HOME_INDICATOR_HEIGHT } from "./layout";
import { AppText } from "./text";

/** The bar's height, and what the app measures around it (src/components/shell/tab-bar.tsx). */
const BAR_HEIGHT = 60;
const LIFT = 10;
const FADE_HEIGHT = 24;
const FADE_INTO_BAR = 0.5;
const BAR_BOTTOM = Math.max(HOME_INDICATOR_HEIGHT, 16) + LIFT;

/** Everything the bar draws over at the bottom of the screen: the gap under it, the bar, and the fade above. */
export const TAB_BAR_SPACE = BAR_BOTTOM + BAR_HEIGHT + FADE_HEIGHT;

/** The icon of each tab (the app's DESTINATIONS, src/config/app-layout.ts). */
const ICONS: Record<AppTabDestination, IconName> = {
  home: "home",
  search: "search",
  categories: "grid",
  cart: "cart",
  account: "user",
};

/**
 * The floating tab bar with Home lit, the tabs the store chose in the order it
 * chose: a pill that floats over the foot of the screen, the active tab a dark
 * pill holding its icon and label, the others their icon only, and a fade from
 * the page's colour under it. Pinned to the bottom of the preview's viewport
 * while the page scrolls beneath it.
 */
export async function TabBar({ tabs = DEFAULT_APP_TABS }: { tabs?: readonly AppTabDestination[] }) {
  const t = await getTranslations("admin.appPreview.tabs");

  return (
    <div
      aria-hidden
      className="pointer-events-none sticky bottom-0 z-10 w-full"
      style={{ height: TAB_BAR_SPACE, marginTop: -TAB_BAR_SPACE }}
    >
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: `linear-gradient(to bottom, transparent, var(--ap-background) ${
            ((FADE_HEIGHT + FADE_INTO_BAR * BAR_HEIGHT) / TAB_BAR_SPACE) * 100
          }%, var(--ap-background))`,
        }}
      />
      <div
        className="absolute inset-x-4 overflow-hidden rounded-full shadow-(--ap-shadow-float)"
        style={{ bottom: BAR_BOTTOM, height: BAR_HEIGHT }}
      >
        <div className="absolute inset-0 bg-(--ap-surface)/80 backdrop-blur-[10px]" />
        <div className="relative flex h-full flex-row items-center px-[7px]">
          {tabs.map((tab) =>
            tab === "home" ? (
              <div
                key={tab}
                className="flex h-[46px] shrink-0 flex-row items-center gap-2 rounded-full bg-(--ap-primary) px-4"
              >
                <AppIcon name={ICONS[tab]} size={24} className="text-(--ap-primary-foreground)" filled />
                <AppText variant="tab" className="text-(--ap-primary-foreground)">
                  {t(tab)}
                </AppText>
              </div>
            ) : (
              <div key={tab} className="flex h-12 flex-1 items-center justify-center">
                <AppIcon name={ICONS[tab]} size={24} />
              </div>
            ),
          )}
        </div>
      </div>
    </div>
  );
}
