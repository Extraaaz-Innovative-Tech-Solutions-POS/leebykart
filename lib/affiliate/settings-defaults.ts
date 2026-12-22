/**
 * The affiliate settings shape, its defaults and `normalizeAffiliateSettings`
 * — everything `models/settings.model.ts` needs for its own schema defaults
 * and its `migrateSettings()` backfill. Deliberately dependency-free (no
 * import of `models/settings.model.ts` or anything that reaches it): that
 * file imports from here, and `lib/affiliate/settings.ts` re-exports
 * everything here plus `getAffiliateSettings()` (which does need
 * `getSettingsLean` from the model file). Splitting it this way breaks what
 * would otherwise be a two-file import cycle — harmless for Node/webpack,
 * but a real `next build` (Turbopack) regression once enough other modules
 * reach both ends of it at once (a cycle's two files landing in the same
 * chunk in an evaluation order that hits the temporal dead zone on one of
 * these constants). Not a hypothetical: this is the diagnosed root cause of
 * exactly that regression, bisected against a clean `feature/affiliate`
 * checkout.
 */
import {
  AFFILIATE_PAYOUT_METHODS,
  DEFAULT_AFFILIATE_PAYOUT_METHODS,
  type AffiliatePayoutMethod,
} from "@/lib/affiliate/payout-methods";

/**
 * Where an affiliate's payout lands. `store_credit` always exists — it needs
 * no payment rail — the rest are a bank account or the affiliate's account on
 * one of the payment gateways. Re-exported so every existing import of these
 * names keeps working; the definition itself lives in payout-methods.ts,
 * which a client component may import directly.
 */
export { AFFILIATE_PAYOUT_METHODS, DEFAULT_AFFILIATE_PAYOUT_METHODS, type AffiliatePayoutMethod };

/** A commission rate that overrides `platformRate` for one category. */
export interface AffiliateCategoryRate {
  categoryId: string;
  rate: number;
}

/**
 * The vendor-funded top-up on the platform's base rate (Phase 3). Declared
 * now so the settings shape never changes once Phase 1 ships; nothing reads
 * it until then.
 */
export interface AffiliateVendorExtraSettings {
  enabled: boolean;
  minRate: number;
  maxRate: number;
  decreaseNoticeDays: number;
}

/** The affiliate's own coupon code, sold at a smaller cut (Phase 4). */
export interface AffiliateCouponSettings {
  enabled: boolean;
  percent: number;
  maxByCurrency: Record<string, number>;
}

/**
 * The top affiliate the `/affiliate` page shows, chosen by the admin. The
 * quote, name and role are the admin's own words (the affiliate's own,
 * ideally — with their OK); the order count and earnings are read live and
 * shown only while `showStats` is on.
 */
export interface AffiliateSpotlightSettings {
  enabled: boolean;
  /** An Affiliate `_id`, or "" for none. */
  affiliateId: string;
  /** Shown instead of the account name when set. */
  name: string;
  role: string;
  quote: string;
  showStats: boolean;
}

/**
 * The parts of the `/affiliate` landing page the admin sets. The copy itself
 * is fixed, translated text; an empty image falls back to the bundled one.
 */
export interface AffiliateLandingSettings {
  heroImage: string;
  videoImage: string;
  spotlight: AffiliateSpotlightSettings;
}

export interface AffiliateSettings {
  /** Master switch. Off: no application, no tracking, no commission. */
  enabled: boolean;
  /** Whether a shopper may apply to join right now. */
  applicationsOpen: boolean;
  /** How long a click keeps crediting its affiliate, in days. */
  attributionWindowDays: number;
  /** The store's base commission, as a percent of the rewardable amount. */
  platformRate: number;
  /** Per-category overrides of `platformRate`. */
  categoryRates: AffiliateCategoryRate[];
  /** The most a single order pays out, per currency. Absent = uncapped. */
  perOrderCapByCurrency: Record<string, number>;
  /** The smallest payout made, per currency — same shape as `orders.commission.minWithdrawalByCurrency`. */
  minPayoutByCurrency: Record<string, number>;
  /** The day of the month payouts are drafted, 1-28 (no month is short of it). */
  payoutDayOfMonth: number;
  payoutMethods: AffiliatePayoutMethod[];
  /** Extra percent paid when the affiliate takes their payout as store credit. */
  creditBonusPercent: number;
  vendorExtra: AffiliateVendorExtraSettings;
  /**
   * A coupon-site affiliate (group "coupon_site") earns `platformRate *
   * couponSiteRateFactor` instead of the full rate — see D2 in the spec.
   */
  couponSiteRateFactor: number;
  affiliateCoupon: AffiliateCouponSettings;
  /** Require tax information before an approved affiliate can be paid. */
  requireTaxInfo: boolean;
  landing: AffiliateLandingSettings;
}

export const DEFAULT_ATTRIBUTION_WINDOW_DAYS = 30;
export const DEFAULT_PLATFORM_RATE = 4;
export const DEFAULT_PAYOUT_DAY_OF_MONTH = 5;
export const DEFAULT_CREDIT_BONUS_PERCENT = 5;
export const DEFAULT_COUPON_SITE_RATE_FACTOR = 0.5;
export const DEFAULT_VENDOR_EXTRA_MAX_RATE = 40;
export const DEFAULT_VENDOR_EXTRA_DECREASE_NOTICE_DAYS = 30;
export const DEFAULT_AFFILIATE_COUPON_PERCENT = 5;

/** Lengths the admin form and the API both hold the landing page's text to. */
export const AFFILIATE_SPOTLIGHT_LIMITS = { name: 80, role: 80, quote: 400 } as const;
const IMAGE_URL_MAX = 2048;
const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** An absolute http(s) URL or a site path; anything else (javascript:, data:) reads as "". */
export function sanitizeLandingImageUrl(value: unknown): string {
  const url = cleanText(value, IMAGE_URL_MAX);
  if (!url) return "";
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  return /^https?:\/\//i.test(url) ? url : "";
}

export function normalizeAffiliateLanding(raw: unknown): AffiliateLandingSettings {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const spot =
    source.spotlight && typeof source.spotlight === "object"
      ? (source.spotlight as Record<string, unknown>)
      : {};
  const affiliateId = cleanText(spot.affiliateId, 24);
  return {
    heroImage: sanitizeLandingImageUrl(source.heroImage),
    videoImage: sanitizeLandingImageUrl(source.videoImage),
    spotlight: {
      enabled: Boolean(spot.enabled),
      affiliateId: OBJECT_ID_PATTERN.test(affiliateId) ? affiliateId : "",
      name: cleanText(spot.name, AFFILIATE_SPOTLIGHT_LIMITS.name),
      role: cleanText(spot.role, AFFILIATE_SPOTLIGHT_LIMITS.role),
      quote: cleanText(spot.quote, AFFILIATE_SPOTLIGHT_LIMITS.quote),
      showStats: spot.showStats === undefined ? true : Boolean(spot.showStats),
    },
  };
}

/** `BDT`, `USD`, `EUR` and `TRY` are the currencies the spec names by default. */
export const DEFAULT_MIN_PAYOUT_BY_CURRENCY: Record<string, number> = {
  BDT: 2500,
  USD: 25,
  EUR: 25,
  TRY: 750,
};

const ATTRIBUTION_WINDOW_RANGE = { min: 1, max: 90 };
const PLATFORM_RATE_RANGE = { min: 0, max: 50 };
const PAYOUT_DAY_RANGE = { min: 1, max: 28 };
// Not given an explicit range in the spec; clamped to what a percent or a
// day count can sensibly mean rather than left to clamp to +/-Infinity.
const PERCENT_RANGE = { min: 0, max: 100 };
const RATE_FACTOR_RANGE = { min: 0, max: 1 };
const NOTICE_DAYS_RANGE = { min: 0, max: 365 };

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

/**
 * A per-currency amount map, filtered exactly like
 * `orders.commission.minWithdrawalByCurrency` is validated on write
 * (app/api/admin/settings/route.ts): a 3-letter currency code, a finite
 * non-negative amount. Anything else is dropped rather than defaulted — a
 * currency the store never configured should read as "no override", not as
 * zero.
 */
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

function sanitizeCategoryRates(value: unknown): AffiliateCategoryRate[] {
  if (!Array.isArray(value)) return [];
  const result: AffiliateCategoryRate[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const categoryId = String((entry as { categoryId?: unknown }).categoryId ?? "");
    if (!categoryId) continue;
    result.push({
      categoryId,
      rate: clamp((entry as { rate?: unknown }).rate, DEFAULT_PLATFORM_RATE, PLATFORM_RATE_RANGE.min, PLATFORM_RATE_RANGE.max),
    });
  }
  return result;
}

export function sanitizePayoutMethods(value: unknown): AffiliatePayoutMethod[] {
  if (!Array.isArray(value)) return [...DEFAULT_AFFILIATE_PAYOUT_METHODS];
  const allowed = new Set<string>(AFFILIATE_PAYOUT_METHODS);
  const methods = value.filter(
    (entry): entry is AffiliatePayoutMethod =>
      typeof entry === "string" && allowed.has(entry),
  );
  // An empty or entirely-invalid list is not "no payout methods" — it is a
  // store that has not configured this yet, so it reads as the defaults.
  return methods.length > 0 ? [...new Set(methods)] : [...DEFAULT_AFFILIATE_PAYOUT_METHODS];
}

export type AffiliateSettingsLike = Partial<{
  enabled: unknown;
  applicationsOpen: unknown;
  attributionWindowDays: unknown;
  platformRate: unknown;
  categoryRates: unknown;
  perOrderCapByCurrency: unknown;
  minPayoutByCurrency: unknown;
  payoutDayOfMonth: unknown;
  payoutMethods: unknown;
  creditBonusPercent: unknown;
  vendorExtra: Partial<{
    enabled: unknown;
    minRate: unknown;
    maxRate: unknown;
    decreaseNoticeDays: unknown;
  }> | null;
  couponSiteRateFactor: unknown;
  affiliateCoupon: Partial<{
    enabled: unknown;
    percent: unknown;
    maxByCurrency: unknown;
  }> | null;
  requireTaxInfo: unknown;
  landing: unknown;
}> | null | undefined;

/**
 * Clamps every number to the spec's range and fills every missing key, so
 * every reader — this phase's code, and every later one — sees the full
 * shape regardless of what the stored document actually has. Needed because
 * `getSettingsLean()` is a `.lean()` read: Mongoose schema defaults never
 * apply to it, so a store saved before this section existed hands back
 * `affiliate: undefined` until `migrateSettings()` backfills it.
 */
export function normalizeAffiliateSettings(
  raw: AffiliateSettingsLike,
): AffiliateSettings {
  const vendorExtra = raw?.vendorExtra ?? undefined;
  const affiliateCoupon = raw?.affiliateCoupon ?? undefined;

  return {
    enabled: Boolean(raw?.enabled),
    applicationsOpen: raw?.applicationsOpen === undefined ? true : Boolean(raw.applicationsOpen),
    attributionWindowDays: clamp(
      raw?.attributionWindowDays,
      DEFAULT_ATTRIBUTION_WINDOW_DAYS,
      ATTRIBUTION_WINDOW_RANGE.min,
      ATTRIBUTION_WINDOW_RANGE.max,
    ),
    platformRate: clamp(raw?.platformRate, DEFAULT_PLATFORM_RATE, PLATFORM_RATE_RANGE.min, PLATFORM_RATE_RANGE.max),
    categoryRates: sanitizeCategoryRates(raw?.categoryRates),
    perOrderCapByCurrency: sanitizeCurrencyMap(raw?.perOrderCapByCurrency, {}),
    minPayoutByCurrency: sanitizeCurrencyMap(
      raw?.minPayoutByCurrency,
      DEFAULT_MIN_PAYOUT_BY_CURRENCY,
    ),
    payoutDayOfMonth: clamp(
      raw?.payoutDayOfMonth,
      DEFAULT_PAYOUT_DAY_OF_MONTH,
      PAYOUT_DAY_RANGE.min,
      PAYOUT_DAY_RANGE.max,
    ),
    payoutMethods: sanitizePayoutMethods(raw?.payoutMethods),
    creditBonusPercent: clamp(
      raw?.creditBonusPercent,
      DEFAULT_CREDIT_BONUS_PERCENT,
      PERCENT_RANGE.min,
      PERCENT_RANGE.max,
    ),
    vendorExtra: {
      enabled: Boolean(vendorExtra?.enabled),
      minRate: clamp(vendorExtra?.minRate, 0, PERCENT_RANGE.min, PERCENT_RANGE.max),
      maxRate: clamp(
        vendorExtra?.maxRate,
        DEFAULT_VENDOR_EXTRA_MAX_RATE,
        PERCENT_RANGE.min,
        PERCENT_RANGE.max,
      ),
      decreaseNoticeDays: clamp(
        vendorExtra?.decreaseNoticeDays,
        DEFAULT_VENDOR_EXTRA_DECREASE_NOTICE_DAYS,
        NOTICE_DAYS_RANGE.min,
        NOTICE_DAYS_RANGE.max,
      ),
    },
    couponSiteRateFactor: clamp(
      raw?.couponSiteRateFactor,
      DEFAULT_COUPON_SITE_RATE_FACTOR,
      RATE_FACTOR_RANGE.min,
      RATE_FACTOR_RANGE.max,
    ),
    affiliateCoupon: {
      enabled: Boolean(affiliateCoupon?.enabled),
      percent: clamp(
        affiliateCoupon?.percent,
        DEFAULT_AFFILIATE_COUPON_PERCENT,
        PERCENT_RANGE.min,
        PERCENT_RANGE.max,
      ),
      maxByCurrency: sanitizeCurrencyMap(affiliateCoupon?.maxByCurrency, {}),
    },
    requireTaxInfo: Boolean(raw?.requireTaxInfo),
    landing: normalizeAffiliateLanding(raw?.landing),
  };
}
