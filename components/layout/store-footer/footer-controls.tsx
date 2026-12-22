"use client";

import { type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { LanguagePopover } from "@/components/layout/store-header/language-popover";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { usePathname, useRouter } from "@/hooks/use-locale-navigation";
import { headerCurrencyLabel } from "@/lib/site-config/header-layout";
import type {
  FooterBackToTopItem,
  FooterCurrencyItem,
  FooterLanguageItem,
} from "@/lib/site-config/footer-layout";
import { useCurrency } from "@/providers/currency-provider";
import {
  swapLocaleInPathname,
  useLanguage,
} from "@/providers/language-provider";

/**
 * The footer's small controls. Each is its own component so its hooks run
 * only where the block is placed — a footer without them reads neither the
 * language nor the currency.
 */

const PILL =
  "inline-flex h-8 min-w-24 items-center justify-center rounded-[6px] border border-current/30 px-4 text-[13px] font-medium leading-none";

/** The language picker the header's Language item opens, from a pill. */
export function FooterLanguagePill({
  item,
  style,
}: {
  item: FooterLanguageItem;
  style?: CSSProperties;
}) {
  const { language, languages } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  return (
    <span className="inline-flex" style={style}>
      <LanguagePopover
        trigger={
          <button
            type="button"
            className={`${PILL} cursor-pointer transition-opacity hover:opacity-70`}
          >
            {item.display === "code" ? language.code.toUpperCase() : language.name}
          </button>
        }
        currentCode={language.code}
        languages={languages}
        onSave={(code) => {
          // Pure navigation, as in the header: the URL locale is the truth.
          if (code !== language.code) {
            router.push(swapLocaleInPathname(pathname, language.code, code));
          }
        }}
      />
    </span>
  );
}

/**
 * The store currency, as a pill. Read-only, like the header's Currency
 * item: prices are in the one currency the admin sets.
 */
export function FooterCurrencyPill({
  item,
  style,
}: {
  item: FooterCurrencyItem;
  style?: CSSProperties;
}) {
  const { currency } = useCurrency();
  return (
    <span className="inline-flex" style={style}>
      <span className={PILL}>{headerCurrencyLabel(item.display, currency)}</span>
    </span>
  );
}

export function FooterBackToTop({
  item,
  style,
}: {
  item: FooterBackToTopItem;
  style?: CSSProperties;
}) {
  const t = useTranslations();
  const say = useFallbackTranslator(t);
  return (
    <span className="inline-flex" style={style}>
      <button
        type="button"
        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        className="cursor-pointer text-sm underline underline-offset-4 transition-colors hover:text-store-link"
      >
        {item.label.trim() || say("footer.backToTop", "Back to Top")}
      </button>
    </span>
  );
}
