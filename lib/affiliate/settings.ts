import "server-only";
import { getSettingsLean } from "@/models/settings.model";
import {
  normalizeAffiliateSettings,
  type AffiliateSettings,
  type AffiliateSettingsLike,
} from "@/lib/affiliate/settings-defaults";

export * from "@/lib/affiliate/settings-defaults";

/**
 * The one reader every affiliate call site uses — P0-2's click route reads
 * `(await getAffiliateSettings()).enabled` to decide whether `/r/CODE` does
 * anything at all. Self-fetching, like `getAuthPageSettings()`: callers never
 * thread a settings object through just to reach this.
 */
export async function getAffiliateSettings(): Promise<AffiliateSettings> {
  const settings = await getSettingsLean();
  return normalizeAffiliateSettings(
    settings.affiliate as AffiliateSettingsLike,
  );
}
