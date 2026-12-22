import { Config, type AppRelease, type BrandColors } from "@/contracts/mobile/rider/v1/config";
import { localeConfig } from "@/config/i18n.config";
import { defineRoute } from "@/lib/api-core/registry";
import { imageSet } from "@/lib/api-core/shop/images";
import { appBaseUrl } from "@/lib/app-url";
import { getAuthPageSettings } from "@/lib/auth/auth-page-settings";
import { MAX_ALLOWED_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { getRiderConfigFacts } from "@/lib/delivery/rider-config-facts";
import { buildLocalePath } from "@/lib/i18n/locale-prefix";
import { resolveCurrency } from "@/lib/intl/currencies";
import { mobileAppReleaseFor, type MobileRiderAppSettings } from "@/lib/settings/mobile-app";
import { readableForegroundColor } from "@/lib/site-config/appearance-colors";
import { getStoreFacts } from "@/lib/storefront/store-facts";

/** Google's 2D Map Tiles: a session is made with the store's browser key, then tiles are drawn with it. */
const GOOGLE_TILE_SESSION_URL = "https://tile.googleapis.com/v1/createSession";
const GOOGLE_TILE_URL = "https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}";

function release(app: MobileRiderAppSettings, platform: "ios" | "android"): AppRelease {
  const { minVersion, latestVersion, storeUrl } = mobileAppReleaseFor(app, platform);
  return {
    ...(minVersion ? { minVersion } : {}),
    ...(latestVersion ? { latestVersion } : {}),
    ...(storeUrl ? { storeUrl } : {}),
  };
}

/** The store's one brand colour in both themes, with the text colour that reads on it. */
function brandColors(primary: string): BrandColors {
  return { primary, primaryForeground: readableForegroundColor(primary) };
}

/**
 * GET /config — the one route an app install may call before it has a
 * session: whether the Rider API is switched on, and the store as the app
 * draws it before anybody signs in (name, languages, colours, versions, maps,
 * the rules for a new account). ISR, the same shape as the business app's own
 * GET /config, expired by the settings tag.
 */
export const riderConfigRoute = defineRoute({
  id: "config.get",
  method: "GET",
  path: "/config",
  auth: "none",
  cache: { kind: "static", revalidate: 60 },
  output: Config,
  handler: async ({ locale, mobileApp }) => {
    // The register page's own flag: the app says "check your email" after
    // sign-up exactly when the website does. All the readers throw on failure.
    const [facts, authPage, rider] = await Promise.all([
      getStoreFacts(),
      getAuthPageSettings(),
      getRiderConfigFacts(),
    ]);
    const { storeDefault, enabled } = facts.routing;
    const webPage = (path: string) => `${appBaseUrl()}${buildLocalePath(locale, path, storeDefault)}`;
    const logo = imageSet(facts.logoUrl);
    const logoDark = imageSet(facts.darkLogoUrl);
    const icon = imageSet(facts.iconUrl);
    const brand = brandColors(facts.primaryColor);
    const policy = facts.passwordPolicy;

    return {
      riderDeliveryEnabled: mobileApp.enabled,
      store: {
        name: facts.storeName,
        ...(logo ? { logo } : {}),
        ...(logoDark ? { logoDark } : {}),
        ...(icon ? { icon } : {}),
        websiteUrl: webPage("/"),
      },
      locale: {
        current: locale,
        default: storeDefault,
        languages: enabled.map((code) => ({
          code,
          name: localeConfig[code].name,
          nativeName: localeConfig[code].nativeName,
          direction: localeConfig[code].direction,
        })),
      },
      currency: { code: resolveCurrency(facts.currencyCode).code },
      theme: {
        mode: facts.defaultMode,
        brand: { light: brand, dark: brand },
      },
      app: {
        ios: release(mobileApp, "ios"),
        android: release(mobileApp, "android"),
      },
      maps: {
        provider: facts.maps.provider,
        ...(facts.maps.tileUrl ? { tileUrl: facts.maps.tileUrl } : {}),
        ...(facts.maps.attribution ? { attribution: facts.maps.attribution } : {}),
        ...(facts.maps.styleUrl ? { styleUrl: facts.maps.styleUrl } : {}),
        ...(facts.maps.styleUrlDark ? { styleUrlDark: facts.maps.styleUrlDark } : {}),
        ...(facts.maps.provider === "google" && facts.maps.googleBrowserKey
          ? {
              google: {
                key: facts.maps.googleBrowserKey,
                sessionUrl: GOOGLE_TILE_SESSION_URL,
                tileUrl: GOOGLE_TILE_URL,
              },
            }
          : {}),
        liveTracking: facts.maps.liveTracking,
      },
      pages: {
        ...(facts.privacyPageShown ? { privacyPolicyUrl: webPage("/privacy") } : {}),
        ...(facts.termsPageShown ? { termsUrl: webPage("/terms") } : {}),
        accountDeletionUrl: webPage("/account-deletion"),
      },
      auth: {
        passwordPolicy: {
          minLength: policy.minPasswordLength,
          maxLength: MAX_ALLOWED_PASSWORD_LENGTH,
          requireUppercase: policy.requireUppercase,
          requireNumber: policy.requireNumbers,
          requireSpecialCharacter: policy.requireSpecialChars,
        },
        emailVerificationRequired: authPage.emailVerificationRequired,
      },
      applications: { fromApp: rider.applicationsFromApp },
      ...(rider.cashChange ? { cashChange: rider.cashChange } : {}),
      chat: { enabled: rider.chatEnabled },
    };
  },
});
