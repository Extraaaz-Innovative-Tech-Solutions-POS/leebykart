import type { Settings } from "./types";

type OrderSettings = Settings["orders"];

/**
 * Loyalty's rules are stored in `settings.orders`, beside the order rules, but
 * edited on their own page (Settings → Loyalty). Order Settings and Loyalty
 * each compare and save only their own keys, so saving one never writes, or
 * reports as unsaved, an edit made on the other — the way `preorder` is split
 * between two pages (preorder-rule-keys.ts).
 */
export const LOYALTY_SETTING_KEYS = [
  "loyaltyEnabled",
  "loyaltySpendPerPoint",
  "loyaltyRedeemEnabled",
  "loyaltyPointValue",
  "loyaltyRedeemMaxPercent",
  "loyaltyRedeemMinPoints",
  "loyaltyVendorFundingEnabled",
  "loyaltyVendorSharePercent",
  "loyaltyExpiryEnabled",
  "loyaltyExpiryDays",
  "loyaltyExpiryReminderDays",
  "loyaltyTierWindowMonths",
  "loyaltyTierSilverPoints",
  "loyaltyTierGoldPoints",
  "loyaltyTierPlatinumPoints",
  "loyaltyTierSilverBonus",
  "loyaltyTierGoldBonus",
  "loyaltyTierPlatinumBonus",
] as const satisfies readonly (keyof OrderSettings)[];

type LoyaltySettingKey = (typeof LOYALTY_SETTING_KEYS)[number];

const IS_LOYALTY_KEY: ReadonlySet<string> = new Set(LOYALTY_SETTING_KEYS);

/** The loyalty keys of `orders`, leaving out the ones it does not hold. */
export function pickLoyaltySettings(
  orders: Partial<OrderSettings> | undefined,
): Partial<Pick<OrderSettings, LoyaltySettingKey>> {
  const picked: Record<string, unknown> = {};
  for (const key of LOYALTY_SETTING_KEYS) {
    const value = orders?.[key];
    if (value !== undefined) picked[key] = value;
  }
  return picked as Partial<Pick<OrderSettings, LoyaltySettingKey>>;
}

/** `orders` without its loyalty keys: what Order Settings edits. */
export function withoutLoyaltySettings<T extends Partial<OrderSettings>>(
  orders: T,
): Omit<T, LoyaltySettingKey> {
  return Object.fromEntries(
    Object.entries(orders).filter(([key]) => !IS_LOYALTY_KEY.has(key)),
  ) as Omit<T, LoyaltySettingKey>;
}
