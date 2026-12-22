import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CalendarDays, ChevronRight, Mail } from "lucide-react";
import Link from "@/components/language/link";
import { Button } from "@/components/ui/button";
import { StoreBreadcrumb } from "@/components/store/store-breadcrumb";
import {
  LegalPageToc,
  LegalPageTocMobile,
} from "@/components/store/legal-page-toc";
import { getLocaleRouting } from "@/lib/i18n/locale-routing";
import { sanitizeHtml } from "@/lib/sanitize";
import {
  CONTENT_PAGE_META,
  fillContentPlaceholders,
  windowPlaceholders,
  RETURN_WINDOW_WORDING,
} from "@/lib/site-config/content-pages-config";
import {
  legalHtmlText,
  legalSectionAnchors,
  type LegalPageKey,
} from "@/lib/site-config/legal-pages";
import { getStorefrontSettings } from "@/lib/storefront/storefront-settings";
import { cn } from "@/lib/utils";

/** The policies a legal page points to, in the footer's order. */
const RELATED_PAGES = [
  "terms",
  "privacy",
  "returns",
  "cookies",
  "accessibility",
] as const;

/**
 * Headings typed inside a section sit under the section's own title (an
 * H2), so an H1 or H2 from the editor reads as an H3 and the rest move one
 * level down with it.
 */
function demoteHeadings(html: string): string {
  return html.replace(
    /<(\/?)h([1-6])\b/gi,
    (_match, slash: string, level: string) =>
      `<${slash}h${Math.min(6, Math.max(3, Number(level) + 1))}`,
  );
}

const SCROLL_MARGIN =
  "scroll-mt-[calc(var(--storefront-header-height,4rem)+1.5rem)]";

/**
 * /terms, /privacy, /returns, /cookies, /accessibility and /affiliate-terms:
 * the title in a muted band
 * with the intro and the date the text last changed, then the sections with
 * "On this page" beside them (from two titled sections up), the store's
 * contact card, and the other policies. Content from
 * `settings.contentPages[pageKey]`, built in Admin → Online Store → Pages.
 */
export async function LegalPageView({
  locale,
  pageKey,
}: {
  locale: string;
  pageKey: LegalPageKey;
}) {
  const settings = await getStorefrontSettings();
  const page = settings.contentPages[pageKey];
  if (!page.visible) notFound();

  const [{ storeDefault }, t] = await Promise.all([
    getLocaleRouting(),
    getTranslations({ locale, namespace: "storeLegalPage" }),
  ]);
  const placeholders = {
    storeName: settings.storeName,
    returnWindow: RETURN_WINDOW_WORDING,
    ...windowPlaceholders(settings.returnWindowDays),
  };
  const fill = (value: string) => fillContentPlaceholders(value, placeholders);

  const title = fill(page.title).trim();
  const intro = fill(page.intro).trim();
  const shown = page.sections
    .filter((section) => section.visible)
    .map((section) => ({
      title: fill(section.title).trim(),
      html: demoteHeadings(sanitizeHtml(fill(section.content))),
    }))
    .filter(
      (section) =>
        section.title ||
        legalHtmlText(section.html) ||
        /<img\b/i.test(section.html),
    );
  const anchors = legalSectionAnchors(shown.map((section) => section.title));
  const sections = shown.map((section, index) => ({
    ...section,
    anchor: anchors[index],
  }));
  const toc = sections
    .filter((section) => section.title)
    .map((section) => ({ id: section.anchor, title: section.title }));
  const showToc = toc.length >= 2;

  const updated = page.updatedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(
        new Date(page.updatedAt),
      )
    : "";

  const related = RELATED_PAGES.filter(
    (key) => key !== pageKey && settings.contentPages[key].visible,
  ).map((key) => ({
    key,
    href: CONTENT_PAGE_META[key].publicPath,
    label: fill(settings.contentPages[key].title).trim(),
  }));

  const email = settings.storeEmail;
  const phone = settings.storePhone;
  const telHref = phone ? `tel:${phone.replace(/[^\d+]/g, "")}` : "";
  const contactHref = settings.contentPages.contact.visible
    ? "/contact"
    : email
      ? `mailto:${email}`
      : telHref;
  const linkClass = "text-foreground underline-offset-4 hover:underline";
  const mail = (chunks: ReactNode) => (
    <a href={`mailto:${email}`} className={linkClass}>
      {chunks}
    </a>
  );
  const call = (chunks: ReactNode) => (
    <a href={telHref} className={linkClass}>
      {chunks}
    </a>
  );
  const contactLine =
    email && phone
      ? t.rich("contactEmailAndPhone", { email, phone, mail, call })
      : email
        ? t.rich("contactEmail", { email, mail })
        : phone
          ? t.rich("contactPhone", { phone, call })
          : null;
  const showContact = page.showContact && Boolean(contactHref);
  const hasAside = showToc || related.length > 0;

  return (
    <>
      {/* `container` carries the theme's own width and beats a max-w-* on
          the same element, so the reading width sits on an inner wrapper. */}
      <section className="bg-muted">
        <div className="container mx-auto px-4 pb-9 pt-5 md:pb-14 md:pt-7">
          <div className="mx-auto max-w-5xl">
            <StoreBreadcrumb
              locale={locale}
              storeDefault={storeDefault}
              items={[{ label: title }]}
              className="mb-0"
            />
            <h1 className="mt-7 text-[2rem] font-bold leading-[1.1] tracking-[-0.03em] text-foreground md:mt-11 md:text-5xl">
              {title}
            </h1>
            {intro ? (
              <p className="mt-3.5 max-w-2xl text-base leading-relaxed text-muted-foreground md:mt-4 md:text-lg">
                {intro}
              </p>
            ) : null}
            {updated ? (
              <p className="mt-5 inline-flex h-8 items-center gap-2 rounded-full border border-border bg-background px-3.5 text-[13px] font-medium text-foreground/80 md:mt-6">
                <CalendarDays aria-hidden className="size-3.5" />
                {t("updated", { date: updated })}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      <div className="container mx-auto px-4 pb-14 pt-7 md:pb-24 md:pt-16">
        <div
          className={cn(
            "mx-auto max-w-5xl",
            hasAside &&
              "lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-16 xl:gap-[4.5rem]",
          )}
        >
          {hasAside ? (
            <aside className="hidden lg:block">
              <div className="sticky top-[calc(var(--storefront-header-height,4rem)+1.5rem)] flex flex-col gap-10">
                {showToc ? (
                  <LegalPageToc items={toc} label={t("onThisPage")} />
                ) : null}
                {related.length > 0 ? (
                  <nav aria-label={t("related")}>
                    <p className="mb-3 text-[13px] font-semibold text-foreground">
                      {t("related")}
                    </p>
                    <ul className="flex flex-col gap-2.5 text-sm leading-snug">
                      {related.map((item) => (
                        <li key={item.key}>
                          <Link
                            href={item.href}
                            className="text-muted-foreground transition-colors hover:text-foreground"
                          >
                            {item.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </nav>
                ) : null}
              </div>
            </aside>
          ) : null}

          <div className="min-w-0 max-w-[42.5rem]">
            {showToc ? (
              <LegalPageTocMobile
                items={toc}
                label={t("onThisPage")}
                className="mb-9 lg:hidden"
              />
            ) : null}

            <div className="flex flex-col gap-10 md:gap-12">
              {sections.map((section) => (
                <section
                  key={section.anchor}
                  id={section.anchor}
                  className={SCROLL_MARGIN}
                >
                  {section.title ? (
                    <h2 className="mb-2.5 text-xl font-semibold leading-snug tracking-[-0.015em] text-foreground md:mb-3 md:text-[1.375rem]">
                      {section.title}
                    </h2>
                  ) : null}
                  <div
                    className="rich-text-content text-base text-foreground/80 [&_h3]:text-lg [&_h4]:text-base [&_h5]:text-base [&_h6]:text-base"
                    dangerouslySetInnerHTML={{ __html: section.html }}
                  />
                </section>
              ))}
            </div>

            {showContact ? (
              <div className="mt-12 flex flex-wrap items-center gap-x-5 gap-y-4 rounded-2xl border border-border p-5 md:mt-16 md:px-6">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Mail aria-hidden className="size-5" />
                </span>
                <div className="min-w-0 flex-[1_1_15rem]">
                  <p className="text-base font-semibold text-foreground">
                    {t(`contactTitle.${pageKey}`)}
                  </p>
                  {contactLine ? (
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      {contactLine}
                    </p>
                  ) : null}
                </div>
                <Button asChild className="w-full sm:w-auto">
                  {contactHref.startsWith("/") ? (
                    <Link href={contactHref}>{t("contactUs")}</Link>
                  ) : (
                    <a href={contactHref}>{t("contactUs")}</a>
                  )}
                </Button>
              </div>
            ) : null}

            {related.length > 0 ? (
              <nav aria-label={t("related")} className="mt-10 lg:hidden">
                <p className="mb-3 text-[13px] font-semibold text-foreground">
                  {t("related")}
                </p>
                <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
                  {related.map((item) => (
                    <li key={item.key}>
                      <Link
                        href={item.href}
                        className="flex min-h-12 items-center justify-between gap-3 px-4 text-[15px] text-foreground transition-colors hover:bg-muted/60"
                      >
                        {item.label}
                        <ChevronRight
                          aria-hidden
                          className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
