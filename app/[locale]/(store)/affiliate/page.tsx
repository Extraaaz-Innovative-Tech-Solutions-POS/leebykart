import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  AffiliateLandingView,
  type AffiliateLandingState,
} from "@/components/store/affiliate-landing/affiliate-landing-view";
import { getStorefrontSettings } from "@/lib/storefront/storefront-settings";
import { getAccountSession } from "@/lib/customers/account-data";
import { buildLoginUrl } from "@/lib/auth/return-path";
import { formatCurrency } from "@/lib/intl/money";
import { getStoreCurrency } from "@/lib/intl/server-currency";
import { CHECKOUT_GATEWAY_LABELS, type CheckoutGatewayId } from "@/lib/payments/checkout-gateway-ids";
import {
  DEFAULT_AFFILIATE_HERO_IMAGE,
  DEFAULT_AFFILIATE_VIDEO_IMAGE,
  getAffiliateSpotlight,
  getViewerAffiliateStatus,
} from "@/lib/affiliate/landing";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "affiliate.landing" });
  const { storeName } = await getStorefrontSettings();
  return {
    title: t("heroTitle", { storeName }),
    description: t("subtitle", { storeName }),
  };
}

/**
 * "Become an affiliate" — shared by every theme and template (a plain
 * storefront page, like /terms or /about, outside the theme's section
 * system). Every number on it is read from Settings → Affiliate; the
 * pictures and the top-affiliate spotlight come from the same screen's
 * Landing page card. Never reads the visitor's session in the cached part of
 * the render: only this page itself (via `getAccountSession`), which is why
 * it alone — not the shared (store) layout — becomes dynamic.
 */
export default async function AffiliatePage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "affiliate.landing" });

  const { affiliate, contentPages, storeName } = await getStorefrontSettings();
  const session = await getAccountSession();
  const userId = session?.user?.id ? String(session.user.id) : null;

  const [viewerStatus, spotlight, storeCurrency] = await Promise.all([
    userId && affiliate.enabled ? getViewerAffiliateStatus(userId) : Promise.resolve(null),
    affiliate.enabled ? getAffiliateSpotlight(affiliate.landing.spotlight) : Promise.resolve(null),
    getStoreCurrency(),
  ]);

  const applyHref = userId ? "/account/affiliate" : buildLoginUrl(locale, "/account/affiliate");

  const state: AffiliateLandingState = !affiliate.enabled
    ? "off"
    : viewerStatus === "approved"
      ? "approved"
      : viewerStatus === "pending"
        ? "pending"
        : affiliate.applicationsOpen
          ? "open"
          : "closed";

  // The store's own currency only: commission is earned on its orders, so a
  // minimum set for another currency never applies (the account page reads
  // the same one).
  const currency = storeCurrency.code;
  const minPayout = affiliate.minPayoutByCurrency[currency];
  const methodLabel = (method: string) =>
    t.has(`methods.${method}`)
      ? t(`methods.${method}`)
      : (CHECKOUT_GATEWAY_LABELS[method as CheckoutGatewayId] ?? method);
  const cashMethods = affiliate.payoutMethods.filter((method) => method !== "store_credit");
  const cashMethodsText = cashMethods.length
    ? new Intl.ListFormat(locale, { type: "disjunction" }).format(cashMethods.map(methodLabel))
    : "";

  return (
    <AffiliateLandingView
      locale={locale}
      storeName={storeName}
      state={state}
      applyHref={applyHref}
      facts={{
        rate: affiliate.platformRate,
        days: affiliate.attributionWindowDays,
        minPayoutText: minPayout ? formatCurrency(minPayout, currency, locale) : null,
        payoutDay: affiliate.payoutDayOfMonth,
        creditBonusPercent: affiliate.creditBonusPercent,
        cashMethodsText,
        offersStoreCredit: affiliate.payoutMethods.includes("store_credit"),
        couponSitePercent: Math.round(affiliate.couponSiteRateFactor * 100),
        requireTaxInfo: affiliate.requireTaxInfo,
        vendorExtra: affiliate.vendorExtra.enabled,
        hasCategoryRates: affiliate.categoryRates.length > 0,
      }}
      heroImage={affiliate.landing.heroImage || DEFAULT_AFFILIATE_HERO_IMAGE}
      videoImage={affiliate.landing.videoImage || DEFAULT_AFFILIATE_VIDEO_IMAGE}
      spotlight={
        spotlight
          ? {
              ...spotlight,
              earnedText:
                spotlight.stats && spotlight.stats.earned > 0
                  ? formatCurrency(spotlight.stats.earned, currency, locale)
                  : null,
            }
          : null
      }
      termsVisible={contentPages["affiliate-terms"].visible}
      contactVisible={Boolean(contentPages.contact?.visible)}
    />
  );
}
