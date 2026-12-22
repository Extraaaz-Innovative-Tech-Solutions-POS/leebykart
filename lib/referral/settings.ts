import "server-only";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import {
  normalizeReferralSettings,
  type ReferralSettings,
  type ReferralSettingsLike,
} from "@/lib/referral/settings-defaults";

export * from "@/lib/referral/settings-defaults";

/**
 * The one reader every referral call site uses — self-fetching, like
 * `getAffiliateSettings()`. The store's loyalty switch is read here rather than
 * threaded in, so a caller never has to remember the D7 rule itself.
 *
 * `getSettingsLean` is imported dynamically — see `getAffiliateSettings()`'s
 * own comment on why a static import of it here is a real circular
 * dependency with `models/settings.model.ts`, not just style.
 */
export async function getReferralSettings(): Promise<ReferralSettings> {
  const { getSettingsLean } = await import("@/models/settings.model");
  const settings = await getSettingsLean();
  return normalizeReferralSettings(
    settings.referral as ReferralSettingsLike,
    isLoyaltyOn(settings.orders),
  );
}
