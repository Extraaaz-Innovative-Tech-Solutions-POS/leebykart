// Direct model import and no `server-only`, like lib/finance/loyalty-liability.ts:
// the finance overview's loyalty reader is loaded by plain scripts too.
import { getSettingsLean } from "@/models/settings.model";
import { isLoyaltyOn } from "@/lib/customers/loyalty";

/**
 * Whether the store runs the loyalty programme, read from the settings document
 * (memoised per request) — see `isLoyaltyOn` for what off means. For a caller
 * that has no settings of its own in hand; one that has passes its `orders` to
 * `isLoyaltyOn` instead. The caller connects to the database first.
 */
export async function loyaltyProgramOn(): Promise<boolean> {
  return isLoyaltyOn((await getSettingsLean())?.orders);
}
