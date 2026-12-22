import "server-only";

import { unstable_cache } from "next/cache";
import { CACHE_TAGS } from "@/lib/cache-invalidation";
import { connectDB } from "@/lib/db";
import { APP_STOREFRONT_KEY, AppStorefront } from "@/models/app-storefront.model";
import { normalizeAppCheckout, type AppCheckoutOverrides } from "./checkout";
import {
  isDefaultAppNavigation,
  normalizeAppNavigation,
  type AppNavigationSettings,
} from "./navigation";
import { normalizeAppTheme, type AppThemeSettings } from "./theme";

export interface AppStorefrontSettings {
  theme: AppThemeSettings;
  navigation: AppNavigationSettings;
  /** Whether the merchant has arranged the bar: the app keeps its own until then. */
  navigationCustomized: boolean;
  /** What the store changed in the checkout for the app; empty = the website's. */
  checkout: AppCheckoutOverrides;
}

async function readAppStorefront(): Promise<AppStorefrontSettings> {
  await connectDB();
  const doc = await AppStorefront.findOne({ key: APP_STOREFRONT_KEY })
    .select("theme navigation checkout")
    .lean();
  const navigation = normalizeAppNavigation(doc?.navigation);
  return {
    theme: normalizeAppTheme(doc?.theme),
    navigation,
    navigationCustomized: doc?.navigation !== undefined && !isDefaultAppNavigation(navigation),
    checkout: normalizeAppCheckout(doc?.checkout),
  };
}

/**
 * The app's storefront settings for GET /config and the other app routes:
 * cached for the whole server, expired by an admin save. A read failure
 * throws, never a default — inside a static route a default would be kept as
 * the store's answer.
 */
export const getAppStorefront = unstable_cache(readAppStorefront, ["app-storefront"], {
  revalidate: 60,
  tags: [CACHE_TAGS.appStorefront],
});

/** Uncached, for the admin's editors: what was saved a moment ago. */
export const getAppStorefrontForAdmin = readAppStorefront;
