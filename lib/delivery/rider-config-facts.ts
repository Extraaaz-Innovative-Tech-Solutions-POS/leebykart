import { unstable_cache } from "next/cache";
import { CACHE_TAGS } from "@/lib/cache-invalidation";
import { connectDB } from "@/lib/db";
import { getSettingsLean } from "@/models/settings.model";
import { resolveOnboardingSettings } from "./onboarding-settings";

/**
 * What the Rider app's GET /config reads beyond the store's facts: whether the
 * store takes applications to become a rider from the app (Settings → Rider
 * onboarding is on, and the app is one of its doors). Cached on the settings
 * tag like the store facts, so a save is seen by the next request.
 */
export interface RiderConfigFacts {
  applicationsFromApp: boolean;
  /** Settings → Store credit → cash change (`maximum` 0: no cap). */
  cashChange?: { enabled: boolean; maximum: number };
  /** Settings → Delivery → Rider chat (on unless switched off). */
  chatEnabled: boolean;
}

async function readRiderConfigFacts(): Promise<RiderConfigFacts> {
  await connectDB();
  const settings = await getSettingsLean();
  const onboarding = resolveOnboardingSettings(settings.riderOnboarding);
  const cashChange = settings.storeCredit?.cashChange;
  return {
    applicationsFromApp: onboarding.enabled && onboarding.sources.app,
    cashChange: { enabled: Boolean(cashChange?.enabled), maximum: Math.max(0, Number(cashChange?.maximum) || 0) },
    chatEnabled: settings.delivery?.riderChat !== false,
  };
}

export const getRiderConfigFacts = unstable_cache(readRiderConfigFacts, ["rider-config-facts"], {
  revalidate: 60,
  tags: [CACHE_TAGS.settings],
});
