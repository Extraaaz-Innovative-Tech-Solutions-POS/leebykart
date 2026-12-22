"use client";

import { DEVICES, resolveDimensions, responsivePaddingStyle, viewportStyle } from "@/lib/site-config/responsive-dimensions";
import { type CSSProperties } from "react";
import {
  Facebook,
  Instagram,
  Link2,
  Linkedin,
  Mail,
  MapPin,
  Phone,
  Store,
  Twitter,
  Youtube,
} from "lucide-react";
import Link from "@/components/language/link";
import { useTranslations } from "next-intl";
import { appConfig } from "@/config/app.config";
import { type Locale } from "@/config/i18n.config";
import { AppImage } from "@/components/ui/app-image";
import { useAppTheme } from "@/providers/theme-provider";
import { useAppSettings } from "@/providers/app-settings-provider";
import { useRenderNow } from "@/components/store/render-clock";
import { useVendorSignupVisible } from "@/hooks/use-vendor-signup-visible";
import { isVendorSignupHref } from "@/lib/vendors/vendor-signup-links";
import {
  getDefaultFooterSettings,
  resolveFooterContactDetails,
  resolveFooterLogoUrl,
  resolveFooterLogoWidths,
  type FooterSettings,
} from "@/lib/site-config/footer-config";
import type { LogoWidths } from "@/lib/site-config/header-config";
import {
  footerLayoutFromSettings,
  resolveFooterLayout,
  type FooterLayout,
  type FooterLayoutColumn,
  type FooterLayoutItem,
  type FooterLayoutRow,
  type FooterLinksItem,
} from "@/lib/site-config/footer-layout";
import { cn } from "@/lib/utils";
import { FooterNewsletter } from "@/components/layout/store-footer/footer-newsletter";
import {
  FooterBackToTop,
  FooterCurrencyPill,
  FooterLanguagePill,
} from "@/components/layout/store-footer/footer-controls";
import { OPEN_COOKIE_SETTINGS_EVENT } from "@/components/consent/cookie-consent-banner";

interface FooterColumn {
  title: string;
  links: { label: string; href: string; target?: string }[];
}

interface StoreFooterProps {
  locale: Locale;
  columns?: FooterColumn[];
  footerSettings?: FooterSettings;
  /** headerLogoWidths() of the header this footer sits under. */
  headerLogoWidths: LogoWidths;
  /** "Become a rider", while the store takes rider applications through the website. */
  riderLink?: { label: string; href: string };
}

/**
 * The layout with one more link in its third link list (the company's, in the
 * footer a store starts with), or its last. Whatever the store built, the
 * link is on the page, once.
 */
function withRiderLink(layout: FooterLayout, link: { label: string; href: string }): FooterLayout {
  const lists = layout.rows.flatMap((row) => row.columns.flatMap((column) => column.items.filter((item) => item.type === "links")));
  const target = lists[Math.min(2, lists.length - 1)];
  if (!target) return layout;
  return {
    ...layout,
    rows: layout.rows.map((row) => ({
      ...row,
      columns: row.columns.map((column) => ({
        ...column,
        items: column.items.map((item) =>
          item === target && item.type === "links"
            ? { ...item, links: [...item.links, { id: "rider-entry", label: link.label, url: link.href }] }
            : item,
        ),
      })),
    })),
  };
}

const TikTokIcon = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
    aria-hidden="true"
  >
    <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5.8 20.1a6.34 6.34 0 0 0 10.86-4.43V9.84a8.16 8.16 0 0 0 4.77 1.52V8.07a4.85 4.85 0 0 1-1.84-1.38z" />
  </svg>
);

const WhatsAppIcon = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
    aria-hidden="true"
  >
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
  </svg>
);

/** A bare phone number becomes a wa.me link; anything else is kept as typed. */
function whatsappHref(value: string | undefined): string {
  const raw = value?.trim() ?? "";
  if (/^\+?[\d\s()-]+$/.test(raw)) {
    const digits = raw.replace(/\D/g, "");
    return digits ? `https://wa.me/${digits}` : "";
  }
  return raw;
}

export function StoreFooter({
  locale,
  columns,
  footerSettings,
  headerLogoWidths,
  riderLink,
}: StoreFooterProps) {
  const t = useTranslations();
  const {
    storeName,
    storeDescription,
    storeEmail,
    storePhone,
    storeAddress,
    logoUrl,
    darkModeLogoUrl,
    socialLinks,
  } = useAppSettings();
  const { isDark } = useAppTheme();
  // "Become a Vendor" is for shoppers; see lib/vendors/vendor-signup-links.ts.
  const showVendorSignup = useVendorSignupVisible();

  const resolvedStoreName =
    typeof storeName === "string" && storeName.trim()
      ? storeName
      : appConfig.name;
  const resolvedDescription =
    typeof storeDescription === "string" && storeDescription.trim()
      ? storeDescription
      : appConfig.description;
  const footerBrand = footerSettings?.brand ?? getDefaultFooterSettings().brand;
  const footerLogoAlt = footerBrand.logoAlt.trim();
  const footerDescription = footerBrand.description.trim();
  const activeColors = isDark
    ? footerSettings?.colors.dark
    : footerSettings?.colors.light;
  // ONE rule for the artwork and ONE for the size, shared with the admin's
  // footer preview — see resolveFooterLogoUrl / resolveFooterLogoWidths.
  const currentLogoUrl = resolveFooterLogoUrl({
    brand: footerBrand,
    storeLogoUrl: typeof logoUrl === "string" ? logoUrl : "",
    storeDarkLogoUrl:
      typeof darkModeLogoUrl === "string" ? darkModeLogoUrl : "",
    isDark,
    backgroundColor: activeColors?.backgroundColor ?? "",
  });
  const logoWidths = resolveFooterLogoWidths(
    footerBrand.logoSize,
    headerLogoWidths,
  );
  const resolvedFooterDescription = footerDescription || resolvedDescription;
  const resolvedContact = footerSettings
    ? resolveFooterContactDetails(footerSettings.contact, {
        phone: storePhone || "",
        email: storeEmail || "",
        address: storeAddress || "",
      })
    : {
        phone: storePhone?.trim() || "",
        email: storeEmail?.trim() || "",
        address: storeAddress?.trim() || "",
      };
  const footerStyle = activeColors
    ? ({
        "--footer-bg": activeColors.backgroundColor,
        "--footer-text": activeColors.textColor,
        "--footer-muted": activeColors.mutedTextColor,
        "--footer-border": activeColors.borderColor,
        "--footer-accent": activeColors.accentColor,
      } as CSSProperties)
    : undefined;
  const contentClass = "chrome-responsive-container";
  const resolveHref = (raw: string) => {
    if (raw.startsWith("http://") || raw.startsWith("https://")) return raw;
    if (raw.startsWith("/")) {
      return raw.startsWith(`/${locale}`) ? raw : `/${locale}${raw}`;
    }
    return `/${locale}/${raw}`;
  };

  const fallbackShop: FooterColumn = {
    title: t("common.products"),
    links: [
      { label: t("nav.products"), href: "/products" },
      { label: t("nav.categories"), href: "/categories" },
      { label: t("nav.vendors"), href: "/vendors" },
      { label: t("nav.deals"), href: "/deals" },
      { label: t("nav.newArrivals"), href: "/new-arrivals" },
    ],
  };
  const fallbackSupport: FooterColumn = {
    title: t("nav.help"),
    links: [
      { label: "Track Order", href: "/track-order" },
      { label: t("nav.faq"), href: "/faq" },
      { label: t("footer.shippingInfo"), href: "/shipping" },
      { label: t("footer.returns"), href: "/returns" },
    ],
  };
  const fallbackCompany: FooterColumn = {
    title: resolvedStoreName,
    links: [
      { label: t("nav.aboutUs"), href: "/about" },
      { label: t("footer.careers"), href: "/careers" },
      { label: t("footer.press"), href: "/press" },
      { label: t("footer.blog"), href: "/blog" },
    ],
  };
  const fallbackLegal: FooterColumn = {
    title: "Legal",
    links: [
      { label: t("footer.termsOfService"), href: "/terms" },
      { label: t("footer.privacyPolicy"), href: "/privacy" },
      { label: t("footer.cookiePolicy"), href: "/cookies" },
      { label: t("footer.accessibility"), href: "/accessibility" },
    ],
  };

  const finalColumns =
    columns && columns.length > 0
      ? columns
      : [fallbackShop, fallbackSupport, fallbackCompany, fallbackLegal];

  const footerSocialLinks = footerSettings?.social.links;
  const socialItems = [
    {
      icon: Facebook,
      href: footerSocialLinks?.facebookUrl || socialLinks.facebookUrl,
      label: "Facebook",
    },
    {
      icon: Twitter,
      href: footerSocialLinks?.twitterUrl || socialLinks.twitterUrl,
      label: "Twitter",
    },
    {
      icon: Instagram,
      href: footerSocialLinks?.instagramUrl || socialLinks.instagramUrl,
      label: "Instagram",
    },
    {
      icon: Youtube,
      href: footerSocialLinks?.youtubeUrl || socialLinks.youtubeUrl,
      label: "YouTube",
    },
    {
      icon: Linkedin,
      href: footerSocialLinks?.linkedinUrl || socialLinks.linkedinUrl,
      label: "LinkedIn",
    },
    {
      icon: TikTokIcon,
      href: footerSocialLinks?.tiktokUrl || socialLinks.tiktokUrl,
      label: "TikTok",
    },
    // Footer-only: Branding keeps no WhatsApp or extra link of its own.
    {
      icon: WhatsAppIcon,
      href: whatsappHref(footerSocialLinks?.whatsappUrl),
      label: "WhatsApp",
    },
    {
      icon: Link2,
      href: footerSocialLinks?.websiteUrl,
      label: "Link",
    },
  ].filter((s) => typeof s.href === "string" && s.href.trim().length > 0);
  // The render's year, in UTC on both sides: a cached page hydrates on a
  // different day than it was drawn, in a different time zone.
  const currentYear = new Date(useRenderNow()).getUTCFullYear();
  const mutedStyle = activeColors
    ? ({ color: "var(--footer-muted)" } as CSSProperties)
    : undefined;
  const headingStyle = activeColors
    ? ({ color: "var(--footer-text)" } as CSSProperties)
    : undefined;

  /**
   * WHAT to draw, as a layout. A store that has built one gets theirs; one
   * that has not gets the arrangement its settings already describe, which
   * is the footer it already had — see footerLayoutFromSettings. There is
   * one renderer either way: a second "legacy" path would be a second
   * footer to keep in step, and the two would drift.
   */
  const baseLayout = footerSettings
    ? resolveFooterLayout(footerSettings.builder, footerSettings)
    : fallbackLayout(finalColumns);
  const layout = riderLink ? withRiderLink(baseLayout, riderLink) : baseLayout;

  const shownLinks = (links: FooterLinksItem["links"]) =>
    links.filter(
      (link) =>
        link.label && (showVendorSignup || !isVendorSignupHref(link.url)),
    );
  /**
   * The Cookie settings link is not a builder item — it is on the page
   * whatever the merchant configured, see consent.*. A footer whose last row
   * carries a line of links (Privacy, Returns…) gets it at the end of that
   * line, as one more of them; any other footer, on a line of its own below.
   */
  const cookieHostId = layout.rows.at(-1)?.columns
    .flatMap((column) => column.items)
    .find(
      (item) =>
        item.type === "links" &&
        item.direction === "row" &&
        shownLinks(item.links).length > 0,
    )?.id;
  const openCookieSettings = () =>
    window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS_EVENT));

  /** One item, in the markup the footer has always drawn it with. */
  const renderItem = (item: FooterLayoutItem) => {
    const inset = responsivePaddingStyle(item);
    switch (item.type) {
      case "brand":
        return (
          <Link
            key={item.id}
            href="/"
            className="flex items-center gap-2"
            style={inset}
          >
            {currentLogoUrl ? (
              // Sized by WIDTH, as the header sizes its logo. Matching the
              // header copies its two recipes exactly: the compact bar's
              // 32px-tall box below `lg`, the brand item's width-only box
              // from `lg` up.
              <span
                className={cn(
                  "relative block max-w-full footer-responsive-logo",
                )}
                style={
                  {
                    ...Object.fromEntries(DEVICES.map((device) => [
                      `--footer-logo-height-${device}`, device !== "desktop" && resolveDimensions(item, device).size === 0 ? "32px" : "auto",
                    ])),
                    ...Object.fromEntries(DEVICES.map((device) => {
                      const sizes = resolveFooterLogoWidths(resolveDimensions(item, device).size, headerLogoWidths);
                      return [`--footer-logo-${device}`, `${device === "desktop" ? sizes.desktop : device === "tablet" ? sizes.tablet ?? sizes.mobile : sizes.mobile}px`];
                    })),
                  } as CSSProperties
                }
              >
                <AppImage
                  src={currentLogoUrl}
                  alt={footerLogoAlt || resolvedStoreName}
                  className={cn(
                    "w-full object-contain object-left footer-responsive-logo-image",
                  )}
                  width={Math.round(logoWidths.desktop)}
                  height={Math.round(logoWidths.desktop / 4)}
                />
              </span>
            ) : (
              <>
                <Store
                  className="h-6 w-6 text-store-link"
                  style={
                    activeColors
                      ? ({ color: "var(--footer-accent)" } as CSSProperties)
                      : undefined
                  }
                />
                <span className="text-xl font-bold">{resolvedStoreName}</span>
              </>
            )}
          </Link>
        );
      case "text":
        return (
          <p
            key={item.id}
            className="max-w-xs text-sm text-muted-foreground"
            style={{ ...mutedStyle, ...inset }}
          >
            {item.text.trim() || resolvedFooterDescription}
          </p>
        );
      case "contact":
        return (
          <div
            key={item.id}
            className="space-y-2 text-sm text-muted-foreground"
            style={{ ...mutedStyle, ...inset }}
          >
            {item.title ? (
              <p className="font-semibold" style={headingStyle}>
                {item.title}
              </p>
            ) : null}
            {resolvedContact.phone && item.showPhone ? (
              <a
                href={`tel:${resolvedContact.phone.replace(/\s+/g, "")}`}
                className="flex items-center gap-2 transition-colors hover:text-store-link"
              >
                <Phone className="h-4 w-4" />
                <span>{resolvedContact.phone}</span>
              </a>
            ) : null}
            {resolvedContact.email && item.showEmail ? (
              <a
                href={`mailto:${resolvedContact.email}`}
                className="flex items-center gap-2 transition-colors hover:text-store-link"
              >
                <Mail className="h-4 w-4" />
                <span>{resolvedContact.email}</span>
              </a>
            ) : null}
            {resolvedContact.address && item.showAddress ? (
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4" />
                <span>{resolvedContact.address}</span>
              </div>
            ) : null}
          </div>
        );
      case "links": {
        // A column sourced from a reusable menu has already had its links
        // resolved server-side (resolveFooterMenuColumns), which is why the
        // item carries both and reads whichever it was given.
        const links = shownLinks(item.links);
        if (links.length === 0) return null;
        return (
          <div key={item.id} style={inset}>
            {item.title ? (
              <h4 className="mb-4 font-semibold" style={headingStyle}>
                {item.title}
              </h4>
            ) : null}
            <ul
              className={
                item.direction === "row"
                  ? "flex flex-wrap items-center gap-x-10 gap-y-2"
                  : "space-y-2"
              }
            >
              {links.map((link, linkIdx) => (
                <li key={`${link.id}-${linkIdx}`}>
                  <Link
                    href={resolveHref(link.url)}
                    // Footer columns are ~25 links: with viewport prefetch
                    // every short page (cart, about, account) fired a server
                    // render per link before the shopper touched one. These
                    // are secondary pages; a click pays one round trip.
                    prefetch={false}
                    className="text-sm text-muted-foreground transition-colors hover:text-store-link"
                    style={mutedStyle}
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
              {item.id === cookieHostId ? (
                <li>
                  <button
                    type="button"
                    onClick={openCookieSettings}
                    className="text-sm text-muted-foreground transition-colors hover:text-store-link"
                    style={mutedStyle}
                  >
                    {t("consent.footerLink")}
                  </button>
                </li>
              ) : null}
            </ul>
          </div>
        );
      }
      case "copyright": {
        const parts = [
          item.showYear ? currentYear : null,
          item.showStoreName ? resolvedStoreName : null,
        ].filter(Boolean);
        return (
          <p
            key={item.id}
            className="text-sm text-muted-foreground"
            style={{ ...mutedStyle, ...inset }}
          >
            {"\u00a9"} {parts.join(" ")}
            {parts.length > 0 ? ". " : ""}
            {item.text.trim() || t("common.allRightsReserved")}
          </p>
        );
      }
      case "payments": {
        const logos = item.logos.filter((logo) => logo.imageUrl.trim());
        const strip = item.imageUrl.trim() ? (
          <AppImage
            key={item.id}
            src={item.imageUrl}
            alt={item.imageAlt || "Payment methods"}
            width={240}
            height={40}
            className="h-8 max-w-[240px] object-contain"
            style={logos.length === 0 && !item.title ? inset : undefined}
          />
        ) : null;
        // The block as it has always drawn: the strip alone, nothing around it.
        if (logos.length === 0 && !item.title) return strip;
        if (!strip && logos.length === 0) return null;
        // Centred or end-aligned logos need the column's width to move in;
        // packed at the start they keep to their own, as they always did.
        const spread = item.logosAlign !== "start";
        return (
          <div
            key={item.id}
            className={cn(
              "flex flex-wrap items-center gap-x-8 gap-y-3",
              spread && "w-full",
            )}
            style={inset}
          >
            {item.title ? (
              <p className="text-base font-semibold" style={headingStyle}>
                {item.title}
              </p>
            ) : null}
            {strip}
            {logos.length > 0 ? (
              <div
                className={cn(
                  "flex flex-wrap items-center gap-2.5",
                  spread && "flex-1",
                )}
                style={spread ? { justifyContent: FLOW_JUSTIFY[item.logosAlign] } : undefined}
              >
                {logos.map((logo) => (
                  <AppImage
                    key={logo.id}
                    src={logo.imageUrl}
                    alt={logo.imageAlt || "Payment method"}
                    width={96}
                    height={40}
                    className="h-9 w-auto max-w-[96px] object-contain"
                  />
                ))}
              </div>
            ) : null}
          </div>
        );
      }
      case "image": {
        if (!item.imageUrl.trim()) return null;
        const picture = (
          <AppImage
            src={item.imageUrl}
            alt={item.imageAlt}
            width={800}
            height={400}
            className="block h-auto w-full"
            style={{ borderRadius: item.radius }}
          />
        );
        const url = item.url.trim();
        if (!url) {
          return (
            <div key={item.id} className="w-full" style={inset}>
              {picture}
            </div>
          );
        }
        return item.newTab ? (
          <a
            key={item.id}
            href={resolveHref(url)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={item.imageAlt || undefined}
            className="block w-full transition-opacity hover:opacity-90"
            style={inset}
          >
            {picture}
          </a>
        ) : (
          <Link
            key={item.id}
            href={resolveHref(url)}
            prefetch={false}
            aria-label={item.imageAlt || undefined}
            className="block w-full transition-opacity hover:opacity-90"
            style={inset}
          >
            {picture}
          </Link>
        );
      }
      case "newsletter":
        return (
          <FooterNewsletter
            key={item.id}
            item={item}
            resolveHref={resolveHref}
            headingStyle={headingStyle}
            mutedStyle={mutedStyle}
            style={inset}
          />
        );
      case "addresses": {
        const addresses = item.addresses.filter((address) => address.text.trim());
        if (addresses.length === 0 && !item.title) return null;
        return (
          <div
            key={item.id}
            className="space-y-5 text-sm text-muted-foreground"
            style={{ ...mutedStyle, ...inset }}
          >
            {item.title ? (
              <p className="font-semibold" style={headingStyle}>
                {item.title}
              </p>
            ) : null}
            {addresses.map((address) => (
              <div key={address.id} className="flex items-start gap-3">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="whitespace-pre-line">{address.text}</span>
              </div>
            ))}
          </div>
        );
      }
      case "language":
        return <FooterLanguagePill key={item.id} item={item} style={inset} />;
      case "currency":
        return <FooterCurrencyPill key={item.id} item={item} style={inset} />;
      case "backToTop":
        return <FooterBackToTop key={item.id} item={item} style={inset} />;
      case "social":
        return socialItems.length > 0 ? (
          <div key={item.id} className="flex items-center gap-4" style={inset}>
            {socialItems.map((social) => (
              <a
                key={social.label}
                href={social.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-muted-foreground transition-colors hover:text-store-link"
                style={mutedStyle}
                aria-label={social.label}
              >
                <social.icon className="h-5 w-5" />
              </a>
            ))}
          </div>
        ) : null;
    }
    return null;
  };

  const renderColumn = (column: FooterLayoutColumn, headingGap?: number) => {
    const drawn = column.items.map(renderItem).filter(Boolean);
    if (drawn.length === 0) return null;
    return (
      <div
        key={column.id}
        className={cn(
          "flex min-w-0",
          headingGap !== undefined && "footer-column--aligned",
          headingGap !== undefined &&
            column.items[0]?.type === "links" &&
            "footer-column--links",
          column.flow === "row" ? "flex-wrap items-center" : "flex-col",
          // Below `lg` the tracks are the grid's own, so a column wider than
          // one track says so by spanning; from `lg` the row states every
          // track explicitly and a span would fight it.
          "footer-responsive-column",
        )}
        style={{
          ...Object.fromEntries(DEVICES.map((device) => [
            `--footer-span-${device}`, device === "desktop" ? "auto" : `span ${column.width > 1 ? 2 : 1}`,
          ])),
          gap: headingGap ?? column.gap,
          justifyContent: FLOW_JUSTIFY[column.justify],
          alignItems:
            column.flow === "row"
              ? ALIGN_ITEMS[column.align.vertical]
              : ALIGN_ITEMS[column.align.horizontal],
        }}
      >
        {headingGap !== undefined && column.items[0]?.type === "brand" ? (
          <>
            {drawn[0]}
            <div
              className="footer-brand-content flex flex-col"
              style={{ gap: column.gap }}
            >
              {drawn.slice(1)}
            </div>
          </>
        ) : drawn}
      </div>
    );
  };

  const renderRow = (row: FooterLayoutRow) => {
    // Only the columns that actually DREW get a track. A column whose items
    // all resolved to nothing — no social URLs set, no payment artwork —
    // would otherwise leave an empty track behind and push its neighbours
    // off their share of the row.
    const drawnColumns = row.columns.filter((column) => renderColumn(column) !== null);
    // Share the logo/heading track in a conventional brand-and-links row.
    // A taller logo then cannot push only the description/contact down.
    const brandColumn = drawnColumns.find(
      (column) => column.items[0]?.type === "brand",
    );
    const alignHeadings = brandColumn && drawnColumns.length > 1 &&
      drawnColumns.every((column) =>
        column.flow === "stack" &&
        column.justify === "start" &&
        column.align.horizontal === "start" &&
        (column === brandColumn ||
          (column.items.length === 1 &&
            column.items[0]?.type === "links" &&
            column.items[0].title &&
            Object.values(column.items[0].padding).every((value) => value === 0))),
      );
    const headingGap = alignHeadings ? brandColumn.gap : undefined;
    const drawn = drawnColumns.map((column) => renderColumn(column, headingGap));
    if (drawn.length === 0) return null;
    const strip = drawnColumns.every((column) => column.width === 1);
    return (
      <div
        key={row.id}
        style={
          row.borderTop
            ? {
                borderTopWidth: row.borderTop,
                borderTopStyle: "solid",
                borderTopColor:
                  row.borderColor ||
                  (activeColors ? "var(--footer-border)" : undefined),
              }
            : undefined
        }
      >
        {/* The page gutter (`px-4`) lives on this box and the row's own
            padding on the one inside it. They used to share one element, and
            the row's inline `padding: 48 0` then overwrote the gutter's left
            and right — so on a phone the footer ran flush to the screen
            edge. Now the row's padding adds to the gutter instead. */}
        <div className={contentClass} style={viewportStyle(layout.viewport, footerSettings?.layout.fullWidth ?? false)}>
          <div style={responsivePaddingStyle(row)}>
            <div
              className={cn(
                "footer-row grid",
                alignHeadings && "footer-row--aligned",
                // Below `lg` the row keeps the shape the footer has always
                // had. A STRIP — every column one track, like the legal
                // line — stacked and centred on a phone and spread across
                // the width from `md`; a BANK with a wide brand column kept
                // the two- and four-track grids, the brand spanning two.
                strip
                  ? "footer-row--strip grid-cols-1 justify-items-center md:justify-items-stretch"
                  : "grid-cols-2 md:grid-cols-4",
              )}
              style={
                {
                  gap: row.gap,
                  ...Object.fromEntries(DEVICES.map((device) => [
                    `--footer-row-span-${device}`, strip || drawnColumns.some((column) => column.responsive?.[device]?.width !== undefined) ? "auto" : undefined,
                  ])),
                  ...Object.fromEntries(DEVICES.map((device) => [
                    `--footer-cols-${device}`, device === "desktop" ||
                      (device === "tablet" && strip) ||
                      drawnColumns.some((column) => column.responsive?.[device]?.width !== undefined)
                        ? drawnColumns.map((column) => `minmax(0, ${resolveDimensions(column, device).width}fr)`).join(" ")
                        : `repeat(${strip ? 1 : device === "mobile" ? 2 : 4}, minmax(0, 1fr))`,
                  ])),
                } as CSSProperties
              }
            >
              {drawn}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <footer
      className="border-t bg-muted/30 text-foreground"
      style={{
        ...footerStyle,
        backgroundColor: activeColors ? "var(--footer-bg)" : undefined,
        color: activeColors ? "var(--footer-text)" : undefined,
        borderColor: activeColors ? "var(--footer-border)" : undefined,
      }}
    >
      {layout.rows.map(renderRow)}
      {/* Not a builder item: a legal requirement, present whatever the
          merchant has configured, in every theme — see cookieHostId. */}
      {cookieHostId ? null : (
        <div className={contentClass}>
          <div className="flex justify-center py-4 md:justify-start">
            <button
              type="button"
              onClick={openCookieSettings}
              className="text-xs text-muted-foreground underline-offset-2 hover:underline"
              style={mutedStyle}
            >
              {t("consent.footerLink")}
            </button>
          </div>
        </div>
      )}
    </footer>
  );
}

/** Where a column seats its items along its own flow. */
const FLOW_JUSTIFY: Record<string, string> = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  between: "space-between",
};
const ALIGN_ITEMS: Record<string, string> = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
};

/**
 * The footer for a surface that has no footer settings at all — the auth
 * pages, which pass their own columns. It is the same two rows, so the one
 * renderer above covers every case and there is no second footer to keep in
 * step with this one.
 */
function fallbackLayout(columns: FooterColumn[]) {
  return footerLayoutFromSettings({
    ...getDefaultFooterSettings(),
    linkColumns: columns.map((column, index) => ({
      id: `fallback-${index}`,
      title: column.title,
      links: column.links.map((link) => ({
        label: link.label,
        href: link.href,
        target: (link.target as "_self" | "_blank") ?? "_self",
        visible: true,
      })),
    })),
  });
}
