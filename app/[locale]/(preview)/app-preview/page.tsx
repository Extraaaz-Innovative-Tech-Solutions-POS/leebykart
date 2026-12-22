import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { USER_ROLES } from "@/config/app.config";
import { AppHomePreview } from "@/components/admin/app-preview/app-home-preview";
import { withSameOrigin } from "@/components/admin/app-preview/same-origin";
import { SectionPreviewBridge } from "@/components/store/section-preview-bridge";
import { SectionPreviewSizer } from "@/components/store/section-preview-sizer";
import { getMobileRuntimeSettings } from "@/lib/api-next/ports";
import { toCategory } from "@/lib/api-core/shop/catalog/summaries";
import { buildHomeBlocks } from "@/lib/api-core/shop/home/home";
import { imageSet } from "@/lib/api-core/shop/images";
import { getAppStorefrontForAdmin } from "@/lib/app-storefront/get-app-storefront";
import { appBaseUrl } from "@/lib/app-url";
import { normalizeAppNavigation } from "@/lib/app-storefront/navigation";
import { normalizeAppTheme } from "@/lib/app-storefront/theme";
import { auth } from "@/lib/auth/auth";
import { readableForegroundColor } from "@/lib/site-config/appearance-colors";
import { pickPreviewSection } from "@/lib/storefront/pages/draft-preview";
import { getDraftAppHomeSections } from "@/lib/storefront/pages/get-home-page";
import { getStoreFacts } from "@/lib/storefront/store-facts";
import { getStorefrontCategories } from "@/lib/storefront/storefront-categories";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

/** Admin-only scaffolding; never something a crawler should keep. */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

function parseDraftTheme(raw: string) {
  try {
    return normalizeAppTheme(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * The shopper app's home DRAFT as the phone draws it — the builder's phone
 * frame (whole screen) or one section of it (`?section=<id>`, a builder
 * row's frame). The draft goes through the same block mappers as GET /home,
 * so the blocks drawn here are exactly the ones the app would receive.
 *
 * Reached only through /api/admin/store-pages/preview; anyone else 404s.
 */
export default async function AppPreviewPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const session = await auth.api.getSession({ headers: await headers() });
  if (session?.user?.role !== USER_ROLES.ADMIN) {
    notFound();
  }

  const query = await searchParams;
  const sectionId = typeof query.section === "string" ? query.section : "";
  const blockId = typeof query.block === "string" ? query.block : "";

  const [draft, facts, runtime, appStorefront, { categories }] = await Promise.all([
    getDraftAppHomeSections(),
    getStoreFacts(),
    getMobileRuntimeSettings(),
    getAppStorefrontForAdmin(),
    getStorefrontCategories(),
  ]);
  const blocks = await buildHomeBlocks(
    sectionId ? pickPreviewSection(draft, sectionId, blockId) : draft,
    { locale, mobileApp: runtime.mobileApp.shop },
  );

  // What GET /config tells the app about the store.
  const logo = imageSet(facts.logoUrl);
  const logoDark = imageSet(facts.darkLogoUrl);
  // The Themes editor previews colours it has not saved yet: its draft theme
  // and the mode being edited ride along in the URL.
  const draftTheme = typeof query.theme === "string" ? parseDraftTheme(query.theme) : null;
  const theme = draftTheme ?? appStorefront.theme;
  const forcedMode = query.mode === "light" || query.mode === "dark" ? query.mode : null;
  const mode = forcedMode ?? (theme.mode === "store" ? facts.defaultMode : theme.mode);
  // The Navigation editor previews a bar it has not saved yet: its tabs ride
  // along in the URL.
  const tabs =
    typeof query.tabs === "string"
      ? normalizeAppNavigation({ tabs: query.tabs.split(",") }).tabs
      : appStorefront.navigation.tabs;
  // The pictures are asked of this page's own origin (see same-origin.ts).
  const shown = withSameOrigin(
    {
      blocks,
      store: {
        name: facts.storeName,
        ...(logo ? { logo } : {}),
        ...(logoDark ? { logoDark } : {}),
        wishlist: true,
      },
      categories: categories.map(toCategory).map(({ id, name, image }) => ({
        id,
        name,
        ...(image ? { image } : {}),
      })),
    },
    appBaseUrl(),
  );
  const preview = (
    <AppHomePreview
      blocks={shown.blocks}
      store={shown.store}
      mode={mode}
      brand={{
        primary: facts.primaryColor,
        primaryForeground: readableForegroundColor(facts.primaryColor),
      }}
      tokenColors={theme.colors[mode]}
      tabs={tabs}
      categories={shown.categories}
      chrome={!sectionId}
    />
  );

  // A phone is 390 pt wide wherever this is drawn: in the builder's phone,
  // in a section row as wide as the editor, or opened in a tab of its own.
  if (sectionId) {
    return (
      <div data-section-preview className="mx-auto w-full max-w-[390px]">
        {preview}
        <SectionPreviewSizer />
      </div>
    );
  }
  return (
    <div className="mx-auto min-h-dvh w-full max-w-[390px]">
      {/* A phone has no scrollbar, and one here would narrow the 390 pt screen. */}
      <style>{"html{scrollbar-width:none}"}</style>
      {preview}
      <SectionPreviewBridge />
    </div>
  );
}
