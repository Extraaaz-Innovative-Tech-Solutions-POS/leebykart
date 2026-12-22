import { ValidationError } from "@/lib/api/errors";
import {
  MAX_LOYALTY_VENDOR_SHARE_PERCENT,
  MIN_LOYALTY_VENDOR_SHARE_PERCENT,
} from "@/lib/loyalty/vendor-funding";
import {
  DEFAULT_LOYALTY_EXPIRY_DAYS,
  MAX_LOYALTY_EXPIRY_DAYS,
  MAX_LOYALTY_EXPIRY_REMINDER_DAYS,
  MIN_LOYALTY_EXPIRY_DAYS,
} from "@/lib/loyalty/expiry-rules";
import {
  DEFAULT_LOYALTY_TIER_THRESHOLDS,
  MAX_LOYALTY_TIER_BONUS_PERCENT,
  MAX_LOYALTY_TIER_THRESHOLD,
  MAX_LOYALTY_TIER_WINDOW_MONTHS,
  MIN_LOYALTY_TIER_WINDOW_MONTHS,
} from "@/lib/loyalty/tier-rules";

/**
 * What the settings API accepts for loyalty's expiry and tiers
 * (lib/loyalty/expiry-rules.ts, lib/loyalty/tier-rules.ts): each setting on its
 * own, then the two rules that compare settings — each tier needs more points
 * than the one below it, and a reminder has to come before the points end. A
 * comparison reads the saved value for a setting the save does not carry.
 *
 * Only what is present in `data` is checked; the rest of the Orders section is
 * validated by the route.
 */
function requireNumber(value: unknown, label: string, min: number, max: number, whole = false) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new ValidationError(`${label} must be between ${min} and ${max}`);
  }
  if (whole && !Number.isInteger(value)) {
    throw new ValidationError(`${label} must be a whole number`);
  }
}

export function validateLoyaltyTierAndExpirySettings(
  data: Record<string, unknown>,
  /** The stored `orders` section. */
  before?: Record<string, unknown> | null,
): void {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(data, key);

  if (has("loyaltyExpiryEnabled") && typeof data.loyaltyExpiryEnabled !== "boolean") {
    throw new ValidationError("Points expiring must be switched on or off");
  }
  if (has("loyaltyExpiryDays")) {
    requireNumber(
      data.loyaltyExpiryDays,
      "Days points last",
      MIN_LOYALTY_EXPIRY_DAYS,
      MAX_LOYALTY_EXPIRY_DAYS,
      true,
    );
  }
  if (has("loyaltyExpiryReminderDays")) {
    requireNumber(
      data.loyaltyExpiryReminderDays,
      "Days before points expire that customers are told",
      0,
      MAX_LOYALTY_EXPIRY_REMINDER_DAYS,
      true,
    );
    const days = Number(
      has("loyaltyExpiryDays")
        ? data.loyaltyExpiryDays
        : (before?.loyaltyExpiryDays ?? DEFAULT_LOYALTY_EXPIRY_DAYS),
    );
    if (Number(data.loyaltyExpiryReminderDays) >= days) {
      throw new ValidationError("The reminder has to come before the points expire");
    }
  }

  if (has("loyaltyTierWindowMonths")) {
    requireNumber(
      data.loyaltyTierWindowMonths,
      "Months of points that decide the tier",
      MIN_LOYALTY_TIER_WINDOW_MONTHS,
      MAX_LOYALTY_TIER_WINDOW_MONTHS,
      true,
    );
  }

  const thresholds = [
    ["loyaltyTierSilverPoints", "Points for Silver", DEFAULT_LOYALTY_TIER_THRESHOLDS.silver],
    ["loyaltyTierGoldPoints", "Points for Gold", DEFAULT_LOYALTY_TIER_THRESHOLDS.gold],
    ["loyaltyTierPlatinumPoints", "Points for Platinum", DEFAULT_LOYALTY_TIER_THRESHOLDS.platinum],
  ] as const;
  for (const [key, label] of thresholds) {
    if (has(key)) requireNumber(data[key], label, 1, MAX_LOYALTY_TIER_THRESHOLD, true);
  }
  if (thresholds.some(([key]) => has(key))) {
    const [silver, gold, platinum] = thresholds.map(([key, , fallback]) =>
      Number(has(key) ? data[key] : (before?.[key] ?? fallback)),
    );
    if (!(silver < gold && gold < platinum)) {
      throw new ValidationError("Each tier needs more points than the one below it");
    }
  }

  for (const [key, label] of [
    ["loyaltyTierSilverBonus", "Silver's extra points"],
    ["loyaltyTierGoldBonus", "Gold's extra points"],
    ["loyaltyTierPlatinumBonus", "Platinum's extra points"],
  ] as const) {
    if (has(key)) requireNumber(data[key], label, 0, MAX_LOYALTY_TIER_BONUS_PERCENT);
  }
}

/**
 * Sellers paying for the points spent on their goods (lib/loyalty/vendor-funding.ts):
 * the store's switch, and the share a funding seller bears — a whole percent.
 */
export function validateLoyaltyVendorFundingSettings(data: Record<string, unknown>): void {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(data, key);

  if (has("loyaltyVendorFundingEnabled") && typeof data.loyaltyVendorFundingEnabled !== "boolean") {
    throw new ValidationError("Sellers funding points must be switched on or off");
  }
  if (has("loyaltyVendorSharePercent")) {
    requireNumber(
      data.loyaltyVendorSharePercent,
      "Share of the points a seller pays",
      MIN_LOYALTY_VENDOR_SHARE_PERCENT,
      MAX_LOYALTY_VENDOR_SHARE_PERCENT,
      true,
    );
  }
}
