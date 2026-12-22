import { ReturnPolicyPage } from "@/contracts/mobile/shop/v1/content";
import { defineRoute } from "@/lib/api-core/registry";
import {
  fillContentPlaceholders,
  RETURN_WINDOW_WORDING,
} from "@/lib/site-config/content-pages-config";
import { buildLegalPageHtml } from "@/lib/site-config/legal-pages";
import { getStorefrontSettings } from "@/lib/storefront/storefront-settings";
import { appHtml } from "./html";
import {
  emailLine,
  pageNotFound,
  pagePlaceholders,
  phoneLine,
  words,
} from "./store-contact";

/**
 * GET /return-policy: the website's /returns (`LegalPageView`), a legal page
 * of sections. Their text goes whole as `html`, every placeholder filled:
 * `{windowDays}` is the window the store enforces (Settings → Orders →
 * Returns), so the page cannot promise another, and `window` says the same.
 * `help` is the store's email and phone, as on the website's contact card.
 * The fixed parts the page once had (steps, rules, statuses) are sections
 * now and are no longer sent on their own. Hidden is not found. Static:
 * expired by the settings tag.
 */
export const returnPolicyRoute = defineRoute({
  id: "content.return-policy",
  method: "GET",
  path: "/return-policy",
  auth: "none",
  cache: { kind: "static", revalidate: 60 },
  output: ReturnPolicyPage,
  handler: async () => {
    const settings = await getStorefrontSettings();
    const page = settings.contentPages.returns;
    if (!page.visible) throw pageNotFound();
    const vars = pagePlaceholders(settings);
    const fill = (value: string) => fillContentPlaceholders(value, vars);
    const contact = settings.contentPages.contact;

    return {
      title: fill(page.title),
      description: words(fill(page.intro)),
      primaryAction: { label: "View my orders", path: "/account/orders" },
      window: { label: "Return window", value: fill(RETURN_WINDOW_WORDING) },
      summary: [],
      help: {
        title: "Questions about returns?",
        email: emailLine(contact.emailTitle, settings.storeEmail),
        phone: phoneLine(contact.phoneTitle, settings.storePhone),
      },
      // The intro is `description`; the sections follow it here.
      html: appHtml(
        fill(buildLegalPageHtml({ intro: "", sections: page.sections })),
      ),
      ...(page.updatedAt ? { updatedAt: page.updatedAt } : {}),
    };
  },
});
