"use client";

import Script from "next/script";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { usePathname } from "@/hooks/use-locale-navigation";
import {
  configureAnalytics,
  flushAnalyticsEvents,
  syncAnalyticsConsent,
  consentModeState,
  getAnalyticsConsent,
  getMarketingConsent,
  trackPageView,
  type AnalyticsConfig,
  updateConsentMode,
  warnAboutDirectAndGtmDuplicates,
} from "@/lib/analytics/events";
import { clearTrackerCookies } from "@/lib/consent/tracker-cookies";
import { useHydrated } from "@/hooks/use-client-value";
import { normalizeMetaPixelId } from "@/lib/analytics/pixel-id";

type StorefrontAnalyticsProps = AnalyticsConfig;

export function StorefrontAnalytics({
  googleAnalyticsId,
  googleTagManagerId,
  facebookPixelId: rawFacebookPixelId,
  tiktokPixelId,
}: StorefrontAnalyticsProps) {
  const facebookPixelId = normalizeMetaPixelId(rawFacebookPixelId);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const hydrated = useHydrated();
  const [analyticsConsent, setAnalyticsConsent] = useState<"granted" | "denied">("denied");
  const [marketingConsent, setMarketingConsent] = useState<"granted" | "denied">("denied");

  useEffect(() => {
    if (!hydrated) return;
    let previous: { analytics: string; marketing: string } | undefined;
    const check = () => {
      const analytics = getAnalyticsConsent();
      const marketing = getMarketingConsent();
      if (previous?.analytics === analytics && previous.marketing === marketing) return;
      setAnalyticsConsent(analytics);
      setMarketingConsent(marketing);
      syncAnalyticsConsent();
      clearTrackerCookies({ analytics: analytics === "denied", marketing: marketing === "denied" });
      previous = { analytics, marketing };
    };
    check();
    window.addEventListener("storify:analytics-consent", check);
    window.addEventListener("storage", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    let channel: BroadcastChannel | undefined;
    try {
      if (typeof window.BroadcastChannel === "function") channel = new window.BroadcastChannel("storify:consent");
    } catch {
      // Storage events, focus and polling still cover restricted browsers.
    }
    channel?.addEventListener("message", check);
    // Also covers cookie expiry, or a cookie-only change while storage is blocked.
    const timer = window.setInterval(check, 1000);
    return () => {
      window.removeEventListener("storify:analytics-consent", check);
      window.removeEventListener("storage", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      channel?.close();
      window.clearInterval(timer);
    };
  }, [hydrated]);

  const config = useMemo(
    () => ({
      googleAnalyticsId,
      googleTagManagerId,
      facebookPixelId,
      tiktokPixelId,
    }),
    [
      googleAnalyticsId,
      googleTagManagerId,
      facebookPixelId,
      tiktokPixelId,
    ],
  );
  const canLoadAnalytics = analyticsConsent === "granted";
  // Meta Pixel and TikTok Pixel: direct ad/remarketing trackers here, so
  // marketing consent gates them — not analytics. See
  // lib/analytics/events.ts's getMarketingConsent() doc comment.
  const canLoadMarketing = marketingConsent === "granted";
  const canLoadAnything = canLoadAnalytics || canLoadMarketing;
  const loadsGoogle = canLoadAnalytics && Boolean(googleTagManagerId || googleAnalyticsId);

  // The Consent Mode default goes out with the Google scripts below, once
  // per page (next/script never re-runs an inline script with the same id);
  // this only tells them about a later change — marketing granted from the
  // footer's Cookie settings while GTM/GA4 are already running.
  const consentModeSent = useRef<boolean | null>(null);
  useEffect(() => {
    if (!loadsGoogle) return;
    if (consentModeSent.current === null) {
      consentModeSent.current = canLoadMarketing;
      return;
    }
    if (consentModeSent.current !== canLoadMarketing) {
      consentModeSent.current = canLoadMarketing;
      updateConsentMode(canLoadMarketing);
    }
  }, [loadsGoogle, canLoadMarketing]);

  useEffect(() => {
    configureAnalytics(config);
    warnAboutDirectAndGtmDuplicates(config);
  }, [config]);

  const query = searchParams.toString();
  const pageUrl = query ? `${pathname}?${query}` : pathname;
  const pageViews = useRef({ url: "", analytics: false, marketing: false });
  useEffect(() => {
    if (!hydrated) return;
    const previous = pageViews.current;
    const changed = previous.url !== pageUrl;
    const analytics = canLoadAnalytics && (changed || !previous.analytics);
    const marketing = canLoadMarketing && (changed || !previous.marketing);
    pageViews.current = { url: pageUrl, analytics: canLoadAnalytics, marketing: canLoadMarketing };
    if (analytics || marketing) trackPageView(pageUrl, { analytics, marketing });
  }, [hydrated, canLoadAnalytics, canLoadMarketing, pageUrl]);

  if (!canLoadAnything) return null;

  return (
    <>
      {/* Before GTM and GA4 run, so neither ever acts without it. */}
      {loadsGoogle && (
        <Script id="storify-consent-mode" strategy="afterInteractive">
          {`
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            gtag('consent', 'default', ${JSON.stringify(consentModeState(canLoadMarketing))});
          `}
        </Script>
      )}

      {canLoadAnalytics && googleTagManagerId && (
        <>
          <Script id="storify-gtm-init" strategy="afterInteractive">
            {`
              window.dataLayer = window.dataLayer || [];
              window.dataLayer.push({'gtm.start': new Date().getTime(), event: 'gtm.js'});
            `}
          </Script>
          <Script
            id="storify-gtm"
            src={`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(
              googleTagManagerId,
            )}`}
            strategy="afterInteractive"
          />
        </>
      )}

      {canLoadAnalytics && googleAnalyticsId && (
        <>
          <Script
            id="storify-ga4"
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(
              googleAnalyticsId,
            )}`}
            strategy="afterInteractive"
          />
          <Script id="storify-ga4-init" strategy="afterInteractive" onReady={flushAnalyticsEvents}>
            {`
              window.dataLayer = window.dataLayer || [];
              function gtag(){dataLayer.push(arguments);}
              window.gtag = window.gtag || gtag;
              gtag('js', new Date());
              gtag('config', ${JSON.stringify(googleAnalyticsId).replace(/</g, '\\u003c')}, { send_page_view: false });
            `}
          </Script>
        </>
      )}

      {canLoadMarketing && facebookPixelId && (
        <Script
          id="storify-meta-pixel"
          src="https://connect.facebook.net/en_US/fbevents.js"
          strategy="afterInteractive"
          onReady={flushAnalyticsEvents}
        />
      )}

      {canLoadMarketing && tiktokPixelId && (
        <Script id="storify-tiktok-pixel" strategy="afterInteractive" onReady={flushAnalyticsEvents}>
          {`
            !function (w, d, t) {
              w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];
              ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"],
              ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};
              for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);
              ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e};
              ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";
              ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=i,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};
              var o=document.createElement("script");o.type="text/javascript",o.async=!0,o.src=i+"?sdkid="+e+"&lib="+t;
              var a=document.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};
              ttq.load(${JSON.stringify(tiktokPixelId).replace(/</g, '\\u003c')});
            }(window, document, 'ttq');
          `}
        </Script>
      )}
    </>
  );
}
