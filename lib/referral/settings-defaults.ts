/**
 * The referral settings shape, its defaults and `normalizeReferralSettings`
 * — everything `models/settings.model.ts` needs for its own schema defaults
 * and its `migrateSettings()` backfill. Deliberately dependency-free (no
 * import of `models/settings.model.ts` or anything that reaches it): that
 * file imports from here, and `lib/referral/settings.ts` re-exports
 * everything here plus `getReferralSettings()` (which does need
 * `getSettingsLean` from the model file). Splitting it this way breaks what
 * would otherwise be a two-file import cycle — the same fix
 * `lib/affiliate/settings-defaults.ts` already applies, and for the same
 * reason (see that file's own comment).
 */

/** Store credit always exists; points only while the store runs loyalty (see `normalizeReferralSettings`). */
export type ReferralRewardTypeSetting = "store_credit" | "points";

export interface ReferralFriendDiscountSettings {
  percent: number;
  maxByCurrency: Record<string, number>;
  minOrderByCurrency: Record<string, number>;
}

export interface ReferralFraudThresholds {
  /** Below this score, a referral is decided automatically (P2-2). */
  reviewAt: number;
  /** At or above this score, a referral is denied automatically (P2-2). */
  denyAt: number;
}

export interface ReferralSettings {
  /** Master switch. Off: no code is minted, `/r/CODE` refuses referral codes, `/account/refer` is unreachable. */
  enabled: boolean;
  friendDiscount: ReferralFriendDiscountSettings;
  /** `"points"` reads back as `"store_credit"` while the store has loyalty switched off (D7). */
  rewardType: ReferralRewardTypeSetting;
  rewardByCurrency: Record<string, number>;
  rewardPoints: number;
  /** How long an unspent referral store-credit lot lasts. */
  creditExpiryDays: number;
  /** The most a referrer may be rewarded for in a rolling year (P2-2). */
  yearlyCap: number;
  /** Delivered orders a customer needs before `/account/refer` mints them a code. */
  referrerMinDeliveredOrders: number;
  fraud: ReferralFraudThresholds;
}

export const DEFAULT_FRIEND_DISCOUNT_PERCENT = 10;
export const DEFAULT_REWARD_POINTS = 200;
export const DEFAULT_CREDIT_EXPIRY_DAYS = 90;
export const DEFAULT_YEARLY_CAP = 25;
export const DEFAULT_REFERRER_MIN_DELIVERED_ORDERS = 1;
export const DEFAULT_FRAUD_REVIEW_AT = 70;
export const DEFAULT_FRAUD_DENY_AT = 85;

/**
 * No amounts out of the box. The spec's own example was ৳200 credit and 10% off
 * up to ৳250, and these used to be seeded as exactly that — but the store sells
 * in one currency, and a BDT amount on a store selling in anything else is read
 * by nothing: the friend's discount had no cap, and a store-credit reward found
 * no amount for the order's currency and never paid. Nothing here can know what
 * "200" is worth in the store's currency, so the settings screen asks for it
 * instead of guessing.
 */
export const DEFAULT_REWARD_BY_CURRENCY: Record<string, number> = {};
export const DEFAULT_FRIEND_MAX_BY_CURRENCY: Record<string, number> = {};

const PERCENT_RANGE = { min: 0, max: 100 };
const CREDIT_EXPIRY_RANGE = { min: 1, max: 365 };
const YEARLY_CAP_RANGE = { min: 1, max: 10000 };
const MIN_DELIVERED_RANGE = { min: 0, max: 50 };
const SCORE_RANGE = { min: 0, max: 100 };

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

/** Same shape and rule as `lib/affiliate/settings-defaults.ts`'s `sanitizeCurrencyMap`. */
function sanitizeCurrencyMap(
  value: unknown,
  fallback: Record<string, number>,
): Record<string, number> {
  if (value == null) return { ...fallback };
  const source =
    value instanceof Map
      ? Object.fromEntries(value as Map<string, unknown>)
      : typeof value === "object"
        ? (value as Record<string, unknown>)
        : null;
  if (!source) return { ...fallback };

  const result: Record<string, number> = {};
  for (const [code, amount] of Object.entries(source)) {
    const upper = code.toUpperCase();
    if (!CURRENCY_CODE_PATTERN.test(upper)) continue;
    const num = Number(amount);
    if (!Number.isFinite(num) || num < 0) continue;
    result[upper] = num;
  }
  return result;
}

export type ReferralSettingsLike = Partial<{
  enabled: unknown;
  friendDiscount: Partial<{
    percent: unknown;
    maxByCurrency: unknown;
    minOrderByCurrency: unknown;
  }> | null;
  rewardType: unknown;
  rewardByCurrency: unknown;
  rewardPoints: unknown;
  creditExpiryDays: unknown;
  yearlyCap: unknown;
  referrerMinDeliveredOrders: unknown;
  fraud: Partial<{ reviewAt: unknown; denyAt: unknown }> | null;
}> | null | undefined;

/**
 * Clamps every number to a sane range and fills every missing key — the same
 * read-time defaulting shape as `lib/affiliate/settings-defaults.ts`'s
 * `normalizeAffiliateSettings`, needed for the same reason: `getSettingsLean()`
 * is a `.lean()` read, so a store saved before this section existed (or whose
 * `migrateSettings()` backfill has not run yet) hands back `referral:
 * undefined`.
 *
 * `rewardType` is read as `"store_credit"` whenever `loyaltyOn` is false,
 * whatever is stored — D7's rule ("loyalty off হলে credit") applies at every
 * read, not only when the settings page happens to be open, and the stored
 * choice comes back when loyalty is switched on again.
 */
export function normalizeReferralSettings(
  raw: ReferralSettingsLike,
  loyaltyOn: boolean,
): ReferralSettings {
  const friendDiscount = raw?.friendDiscount ?? undefined;
  const fraud = raw?.fraud ?? undefined;

  const reviewAt = clamp(fraud?.reviewAt, DEFAULT_FRAUD_REVIEW_AT, SCORE_RANGE.min, SCORE_RANGE.max);
  const denyAtRaw = clamp(fraud?.denyAt, DEFAULT_FRAUD_DENY_AT, SCORE_RANGE.min, SCORE_RANGE.max);
  // A store cannot configure "deny below review" — the bands would overlap
  // and every referral in between would be undecidable.
  const denyAt = Math.max(reviewAt, denyAtRaw);

  return {
    enabled: Boolean(raw?.enabled),
    friendDiscount: {
      percent: clamp(
        friendDiscount?.percent,
        DEFAULT_FRIEND_DISCOUNT_PERCENT,
        PERCENT_RANGE.min,
        PERCENT_RANGE.max,
      ),
      maxByCurrency: sanitizeCurrencyMap(
        friendDiscount?.maxByCurrency,
        DEFAULT_FRIEND_MAX_BY_CURRENCY,
      ),
      minOrderByCurrency: sanitizeCurrencyMap(friendDiscount?.minOrderByCurrency, {}),
    },
    rewardType: loyaltyOn && raw?.rewardType === "points" ? "points" : "store_credit",
    rewardByCurrency: sanitizeCurrencyMap(raw?.rewardByCurrency, DEFAULT_REWARD_BY_CURRENCY),
    rewardPoints: clamp(raw?.rewardPoints, DEFAULT_REWARD_POINTS, 0, 1_000_000),
    creditExpiryDays: clamp(
      raw?.creditExpiryDays,
      DEFAULT_CREDIT_EXPIRY_DAYS,
      CREDIT_EXPIRY_RANGE.min,
      CREDIT_EXPIRY_RANGE.max,
    ),
    yearlyCap: clamp(raw?.yearlyCap, DEFAULT_YEARLY_CAP, YEARLY_CAP_RANGE.min, YEARLY_CAP_RANGE.max),
    referrerMinDeliveredOrders: clamp(
      raw?.referrerMinDeliveredOrders,
      DEFAULT_REFERRER_MIN_DELIVERED_ORDERS,
      MIN_DELIVERED_RANGE.min,
      MIN_DELIVERED_RANGE.max,
    ),
    fraud: { reviewAt, denyAt },
  };
}
