import { unstable_cache } from "next/cache";
import { CACHE_TAGS } from "@/lib/cache-invalidation";
import { connectDB } from "@/lib/db";
import { resolveOnboardingSettings } from "@/lib/delivery/onboarding-settings";
import { mobileAppReleaseFor, resolveMobileAppSettings } from "@/lib/settings/mobile-app";
import { getSettings } from "@/models/settings.model";

/** Where the Rider app is listed, per platform; a platform without a store URL is left out. */
export interface RiderStoreLinks {
  ios?: string;
  android?: string;
}

export interface RiderDoor {
  /** The store takes applications through the website: the landing, footer and account entries show. */
  open: boolean;
  stores: RiderStoreLinks;
  /** The Rider app's URL scheme, for "Open the Rider app" on a phone; "" when the store has not set one. */
  scheme: string;
}

/**
 * What the storefront shows about riders: whether the website door is open
 * (`riderOnboarding.enabled && sources.website`) and the Rider app's store
 * listings (none while the Rider app is off). One cached read on the settings
 * tag, so the footer on every page does not cost a database round trip.
 */
export const getRiderDoor = unstable_cache(
  async (): Promise<RiderDoor> => {
    await connectDB();
    const settings = await getSettings();
    const onboarding = resolveOnboardingSettings(settings.riderOnboarding);
    const rider = resolveMobileAppSettings(settings.mobileApp).rider;
    const stores: RiderStoreLinks = {};
    if (rider.enabled) {
      const ios = mobileAppReleaseFor(rider, "ios").storeUrl;
      const android = mobileAppReleaseFor(rider, "android").storeUrl;
      if (ios) stores.ios = ios;
      if (android) stores.android = android;
    }
    return { open: onboarding.enabled && onboarding.sources.website, stores, scheme: rider.enabled ? rider.scheme : "" };
  },
  ["rider-door"],
  { revalidate: 60, tags: [CACHE_TAGS.settings] },
);
