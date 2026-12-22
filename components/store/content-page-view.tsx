import { type Locale } from "@/config/i18n.config";
import { sanitizeHtml } from "@/lib/sanitize";
import { StoreBreadcrumb } from "@/components/store/store-breadcrumb";

interface ContentPageViewProps {
  locale: string;
  /** The language served without a URL prefix — see `StoreBreadcrumb`. */
  storeDefault: Locale;
  title: string;
  content: string;
}

/**
 * Shell for the merchant's own pages (/pages/{handle}), written as one block
 * of rich text. The legal pages, written as sections, use `LegalPageView`.
 */
export function ContentPageView({
  locale,
  storeDefault,
  title,
  content,
}: ContentPageViewProps) {
  return (
    <section className="py-10 md:py-14">
      <div className="container mx-auto max-w-4xl px-4">
        {/* The title is the crumb: these pages are named by the merchant, so
            there is no fixed label to translate. */}
        <StoreBreadcrumb
              locale={locale}
              storeDefault={storeDefault}
              items={[{ label: title }]} />

        <article className="rounded-2xl border border-border/70 bg-card/95 p-6 md:p-8">
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{title}</h1>
          <div
            className="rich-text-content mt-6 max-w-none text-muted-foreground"
            dangerouslySetInnerHTML={{ __html: sanitizeHtml(content) }}
          />
        </article>
      </div>
    </section>
  );
}
