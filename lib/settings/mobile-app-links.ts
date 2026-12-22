import { RIDER_WEB_LINK_PATTERNS } from "@/contracts/mobile/rider/v1/links";
import { APP_LINK_PATTERNS } from "@/contracts/mobile/shop/v1/links";
import type { MobileRiderAppSettings, MobileShopAppSettings } from "@/lib/settings/mobile-app";

/**
 * The two files that let the store's own links open in its apps
 * instead of the browser: Apple's apple-app-site-association and
 * Android's assetlinks.json, served under /.well-known/ from Settings →
 * Mobile app. The shopper app claims the storefront's pages and the Rider app
 * the become-a-rider page (an invitation's link). Each file is null — and its
 * route answers 404 — while no app has its API on and its identity filled in.
 */

/**
 * The paths the app claims: the link table's (contracts … links.ts), with and
 * without a language in front ("/products/*" and "/??/products/*" — every
 * store language is two letters). Anything else stays on the website.
 */
function claimedPaths(): string[] {
  const paths: string[] = [];
  for (const pattern of APP_LINK_PATTERNS) {
    const path = pattern.replace(/:[^/]+/g, "*");
    if (path === "/") {
      paths.push("/", "/??", "/??/");
    } else {
      paths.push(path, `/??${path}`);
    }
  }
  return paths;
}

/** The Rider app's website pages, with and without a language in front. */
function riderClaimedPaths(): string[] {
  return RIDER_WEB_LINK_PATTERNS.flatMap((path) => [path, `/??${path}`]);
}

export function appleAppSiteAssociation(shop: MobileShopAppSettings, rider?: MobileRiderAppSettings) {
  const apps: Array<{ appId: string; paths: string[] }> = [];
  if (shop.enabled && shop.ios.teamId && shop.ios.bundleId) {
    apps.push({ appId: `${shop.ios.teamId}.${shop.ios.bundleId}`, paths: claimedPaths() });
  }
  if (rider?.enabled && rider.ios.teamId && rider.ios.bundleId) {
    apps.push({ appId: `${rider.ios.teamId}.${rider.ios.bundleId}`, paths: riderClaimedPaths() });
  }
  if (apps.length === 0) return null;
  return {
    applinks: {
      details: apps.map((app) => ({
        appIDs: [app.appId],
        components: app.paths.map((path) => ({ "/": path })),
      })),
    },
    // The website's saved passwords offered in the apps' sign-in.
    webcredentials: { apps: apps.map((app) => app.appId) },
  };
}

export function androidAssetLinks(shop: MobileShopAppSettings, rider?: MobileRiderAppSettings) {
  const statements = [shop, rider]
    .filter((app): app is MobileShopAppSettings | MobileRiderAppSettings => Boolean(app))
    .filter((app) => app.enabled && app.android.packageName && app.android.sha256CertFingerprints.length > 0)
    .map((app) => ({
      relation: [
        "delegate_permission/common.handle_all_urls",
        // The website's saved passwords offered in the app's sign-in.
        "delegate_permission/common.get_login_creds",
      ],
      target: {
        namespace: "android_app",
        package_name: app.android.packageName as string,
        sha256_cert_fingerprints: app.android.sha256CertFingerprints,
      },
    }));
  return statements.length > 0 ? statements : null;
}
