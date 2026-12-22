import { CONTENT_PAGE_REASONS, ContentPage } from "@/contracts/mobile/shop/v1/content";
import { MobileApiError } from "@/lib/api-core/errors";
import { defineRoute } from "@/lib/api-core/registry";
import { fillContentPlaceholders } from "@/lib/site-config/content-pages-config";
import { isLegalPageKey } from "@/lib/site-config/legal-pages";
import { getLandingPage } from "@/lib/storefront/pages/get-landing-page";
import { getStorefrontSettings } from "@/lib/storefront/storefront-settings";
import { appHtml } from "./html";
import { pagePlaceholders } from "./store-contact";

function isoTime(value: string): string | undefined {
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

const notFound = () => new MobileApiError(404, "NOT_FOUND", "This page is not available.");

/**
 * GET /pages/{handle}: a page the merchant writes, as the website shows it:
 * the legal pages (/privacy, /terms, /returns, /cookies, /accessibility,
 * /affiliate-terms)
 * (`LegalPageView`: its visible sections under their headings, `{storeName}`
 * and the return window filled in, `updatedAt` once the text has been
 * saved), and the merchant's own pages at /pages/{handle}. Hidden is not found, as on the
 * website. A handle the theme builds as a landing page wins on the website
 * (app/[locale]/(store)/pages/[handle]/page.tsx), and has no `html` to send.
 * Static: expired by the settings tag.
 */
export const contentPageRoute = defineRoute({
  id: "content.pages.detail",
  method: "GET",
  path: "/pages/{handle}",
  auth: "none",
  cache: { kind: "static", revalidate: 60 },
  reasons: { values: CONTENT_PAGE_REASONS },
  output: ContentPage,
  handler: async ({ params }) => {
    const handle = params.handle;
    const settings = await getStorefrontSettings();
    const { contentPages } = settings;

    if (isLegalPageKey(handle)) {
      const page = contentPages[handle];
      if (!page.visible) throw notFound();
      const vars = pagePlaceholders(settings);
      return {
        handle,
        title: fillContentPlaceholders(page.title, vars),
        html: appHtml(fillContentPlaceholders(page.content, vars)),
        ...(page.updatedAt ? { updatedAt: page.updatedAt } : {}),
      };
    }

    if (await getLandingPage(handle)) {
      throw new MobileApiError(404, "NOT_FOUND", "This page is shown on the website only.", {
        reason: "WEB_ONLY",
      });
    }
    const page = contentPages.customPages.find((item) => item.handle === handle && item.visible);
    if (!page) throw notFound();
    const updatedAt = isoTime(page.updatedAt);
    return {
      handle,
      title: page.title,
      html: appHtml(page.content),
      ...(updatedAt ? { updatedAt } : {}),
    };
  },
});
