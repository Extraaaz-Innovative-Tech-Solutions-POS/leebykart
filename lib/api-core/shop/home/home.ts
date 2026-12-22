import { Home, type HomeBlock } from "@/contracts/mobile/shop/v1/home";
import { defineRoute } from "@/lib/api-core/registry";
import { resolveCurrency } from "@/lib/intl/currencies";
import type { MobileShopAppSettings } from "@/lib/settings/mobile-app";
import { getAppHomePageSections } from "@/lib/storefront/pages/get-home-page";
import { getHomeCopy } from "@/lib/storefront/section-data/home-copy";
import { drawnSections } from "@/lib/storefront/sections/drawn";
import type { SectionInstance } from "@/lib/storefront/sections/types";
import { getStoreFacts } from "@/lib/storefront/store-facts";
import { getStorefrontSettings } from "@/lib/storefront/storefront-settings";
import { catalogContext } from "../catalog/product-card";
import { HOME_BLOCK_MAPPERS } from "./blocks";

/**
 * A home page's sections as the app's blocks, one per section it draws, in
 * its order. GET /home sends the published page through it; the builder's
 * phone preview sends the draft, so the preview shows exactly what the app
 * would receive.
 */
export async function buildHomeBlocks(
  sections: SectionInstance[],
  input: {
    locale: string;
    mobileApp: Pick<MobileShopAppSettings, "allowDigitalPurchases">;
  },
): Promise<HomeBlock[]> {
  const [facts, storefront, copy] = await Promise.all([
    getStoreFacts(),
    getStorefrontSettings(),
    getHomeCopy(input.locale),
  ]);
  const ctx = {
    locale: input.locale,
    defaultLanguage: storefront.defaultLanguage,
    catalog: catalogContext(facts, input.mobileApp),
    currency: resolveCurrency(facts.currencyCode),
    copy,
  };
  const drawn = drawnSections(sections, {
    isMultiVendorEnabled: storefront.isMultiVendorEnabled,
    themeId: storefront.theme.id,
  });
  const blocks = await Promise.all(
    drawn.map((section) => {
      const map = HOME_BLOCK_MAPPERS[section.instance.type];
      return section.empty || !map ? null : map(section, ctx);
    }),
  );
  return blocks.filter((block) => block !== null);
}

/**
 * GET /home: the app's home page as blocks (contracts … home.ts) — its own
 * page from Online Store → Mobile App once published, the web's home page
 * until then.
 *
 * Static (ISR), like the web's home page: kept until a tag of something it
 * read expires (the home documents and settings, products, categories,
 * collections, brands, sliders, coupons, blog posts, paid placements) or for a
 * minute. What changes on a schedule — a slide's window, a coupon's dates, a
 * countdown, a booking that starts — is decided when it is made, as on the
 * web. Every read throws on failure: nothing missing is ever kept as the
 * store's home.
 */
export const homeRoute = defineRoute({
  id: "home.get",
  method: "GET",
  path: "/home",
  auth: "none",
  cache: { kind: "static", revalidate: 60 },
  output: Home,
  handler: async ({ locale, mobileApp }) => {
    const page = await getAppHomePageSections();
    return { blocks: await buildHomeBlocks(page.sections, { locale, mobileApp }) };
  },
});
