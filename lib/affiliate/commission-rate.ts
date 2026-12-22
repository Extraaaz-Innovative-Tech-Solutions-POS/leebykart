/**
 * The pure arithmetic behind an affiliate commission row: the rate table, the
 * per-order cap split, and the refund target. Kept dependency-free (just
 * `lib/intl/money`) so it is unit-testable without a database and nothing in
 * `lib/affiliate/commissions.ts` (the DB-touching orchestration) has to carry
 * its own copy of a formula the tests exercise directly.
 */

import { currencyPriceScale, quantizeToCurrency, roundMoney } from "@/lib/intl/money";
import type { AffiliateSettings } from "@/lib/affiliate/settings";

export interface RateLineLike {
  price?: number;
  quantity?: number;
  lineDiscount?: { amount?: number } | null;
  couponDiscount?: number | null;
  productId?: unknown;
}

export interface RateConsignmentLike {
  subtotal?: number;
  commission?: number;
  items?: ReadonlyArray<RateLineLike | null | undefined> | null;
}

export interface RateAffiliateLike {
  customRate?: number | null;
  group?: string | null;
}

type RateSettingsLike = Pick<AffiliateSettings, "platformRate" | "categoryRates" | "couponSiteRateFactor">;

/** `price * quantity`, less its own line discount and its coupon share — never negative. */
export function lineRewardable(item: RateLineLike): number {
  const lineTotal = Number(item.price || 0) * Number(item.quantity || 0);
  const lineDiscount = Number(item.lineDiscount?.amount || 0);
  const couponShare = Number(item.couponDiscount || 0);
  return Math.max(0, lineTotal - lineDiscount - couponShare);
}

/**
 * One line's rate (percent), before the marketplace cap: the affiliate's own
 * override, else the product's category rate, else the platform default. A
 * coupon-site affiliate (group `"coupon_site"` — a deal-aggregator that
 * republishes codes rather than referring its own audience, D2) earns only a
 * fraction of whatever that would be — unless `customRate` already overrides
 * it, since an admin-set override is meant to replace the whole table, the
 * factor included.
 */
export function baseLineRate(
  categoryId: string | null,
  affiliate: RateAffiliateLike,
  settings: RateSettingsLike,
): number {
  if (typeof affiliate.customRate === "number") return affiliate.customRate;
  const categoryRate = categoryId
    ? settings.categoryRates.find((entry) => entry.categoryId === categoryId)
    : undefined;
  const rate = categoryRate ? categoryRate.rate : settings.platformRate;
  return affiliate.group === "coupon_site" ? rate * settings.couponSiteRateFactor : rate;
}

/**
 * One consignment's raw commission (before the per-order cap) and its
 * weighted rate, for display. A marketplace vendor's line never earns past
 * that vendor's own commission ratio (`sub.commission / sub.subtotal`) — the
 * platform cannot give away more of a sale than it collected from it; a
 * house line (`isOwn`) carries no such ceiling, since there is no vendor cut
 * to exceed.
 */
export function computeConsignmentCommission(params: {
  sub: RateConsignmentLike;
  isOwn: boolean;
  categoryByProductId: ReadonlyMap<string, string | null>;
  affiliate: RateAffiliateLike;
  settings: RateSettingsLike;
}): { rawAmount: number; weightedRatePercent: number } {
  const subtotal = Number(params.sub.subtotal || 0);
  const commission = Number(params.sub.commission || 0);
  const vendorRatioPercent = subtotal > 0 ? (commission / subtotal) * 100 : 0;

  let base = 0;
  let earned = 0;
  for (const item of params.sub.items || []) {
    if (!item) continue;
    const lineBase = lineRewardable(item);
    if (lineBase <= 0) continue;
    const categoryId = item.productId
      ? params.categoryByProductId.get(String(item.productId)) ?? null
      : null;
    let rate = baseLineRate(categoryId, params.affiliate, params.settings);
    if (!params.isOwn) rate = Math.min(rate, vendorRatioPercent);
    rate = Math.max(0, rate);
    base += lineBase;
    earned += lineBase * (rate / 100);
  }

  return {
    rawAmount: roundMoney(earned),
    weightedRatePercent: base > 0 ? (earned / base) * 100 : 0,
  };
}

/**
 * Split `total` across `weights` to the currency's smallest unit, so the
 * shares add back up exactly. The same algorithm `splitCouponDiscount`
 * (`lib/catalog/coupons.ts`) uses — copied, not imported, so this module
 * stays dependency-free rather than pulling in the whole coupon stack (and
 * through it `@/models`) for one small loop.
 */
export function splitAmountByWeights(
  total: number,
  weights: Record<string, number>,
  currency: string,
): Record<string, number> {
  const entries = Object.entries(weights).filter(([, weight]) => weight > 0);
  const totalWeight = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (!(total > 0) || totalWeight <= 0) return {};

  const factor = 10 ** currencyPriceScale(currency);
  const round = (value: number) => quantizeToCurrency(value, currency);
  const target = round(total);
  const shares: Record<string, number> = {};
  let assigned = 0;
  for (const [key, weight] of entries) {
    // A hair of slack before flooring, so float noise does not lose a whole unit.
    const share = Math.floor(((target * weight) / totalWeight) * factor + 1e-9) / factor;
    shares[key] = share;
    assigned += share;
  }
  const remainder = round(target - assigned);
  if (remainder !== 0) {
    const [largestKey] = [...entries].sort((a, b) => b[1] - a[1])[0];
    shares[largestKey] = round(shares[largestKey] + remainder);
  }
  return shares;
}

/**
 * Cap an order's consignment commissions to `capByCurrency[currency]`,
 * cent-exact across whichever rows are still live. Uncapped (or a currency
 * the store never configured a cap for) just quantizes each row's own raw
 * amount.
 */
export function splitPerOrderCap(
  rawAmountsByKey: Record<string, number>,
  capByCurrency: Record<string, number>,
  currency: string,
): Record<string, number> {
  const cap = capByCurrency[currency.toUpperCase()];
  const rawTotal = roundMoney(
    Object.values(rawAmountsByKey).reduce((sum, value) => sum + Math.max(0, value), 0),
  );
  if (typeof cap !== "number" || !(rawTotal > cap)) {
    return Object.fromEntries(
      Object.entries(rawAmountsByKey).map(([key, value]) => [
        key,
        quantizeToCurrency(Math.max(0, value), currency),
      ]),
    );
  }
  if (rawTotal <= 0 || cap <= 0) {
    return Object.fromEntries(Object.keys(rawAmountsByKey).map((key) => [key, 0]));
  }
  return splitAmountByWeights(cap, rawAmountsByKey, currency);
}

/**
 * A row's refund-adjusted target: the original (pre-refund) amount, scaled
 * down by how much of its base has been refunded since, never negative —
 * then split back into its platform and vendor shares in the same ratio the
 * two frozen rates carry, cent-exact.
 *
 * The commission engine supplies frozen, capped original amounts. Rate-only
 * callers retain the uncapped arithmetic for compatibility. The platform/vendor split uses
 * `splitAmountByWeights` — the same cent-exact allocator the per-order cap
 * already uses — so `platformTarget + vendorTarget` always sums back to
 * `target`, whatever currency's smallest unit is in play; a vendor with
 * `vendorRate: 0` simply gets a `vendor` weight of zero, which
 * `splitAmountByWeights` already drops, so `vendorTarget` comes back `0`
 * without a special case here.
 */
export function computeSyncTarget(params: {
  baseAmount: number;
  platformRate: number;
  vendorRate: number;
  originalPlatformAmount?: number;
  originalVendorAmount?: number;
  refundedMerchandiseForVendor: number;
  currency: string;
}): { target: number; platformTarget: number; vendorTarget: number; refundedBase: number } {
  const refundedBase = quantizeToCurrency(
    Math.min(params.baseAmount, Math.max(0, params.refundedMerchandiseForVendor)),
    params.currency,
  );
  const survivalRatio =
    params.baseAmount > 0 ? Math.max(0, 1 - refundedBase / params.baseAmount) : 0;
  const platformOriginal = params.originalPlatformAmount ?? params.baseAmount * params.platformRate / 100;
  const vendorOriginal = params.originalVendorAmount ?? params.baseAmount * params.vendorRate / 100;
  const originalAmount = quantizeToCurrency(roundMoney(platformOriginal + vendorOriginal), params.currency);
  const target = quantizeToCurrency(roundMoney(originalAmount * survivalRatio), params.currency);
  const shares = splitAmountByWeights(
    target,
    { platform: platformOriginal, vendor: vendorOriginal },
    params.currency,
  );
  return {
    target,
    platformTarget: shares.platform ?? 0,
    vendorTarget: shares.vendor ?? 0,
    refundedBase,
  };
}

/**
 * One consignment's vendor-FUNDED raw commission (before any cap — the
 * per-order cap in `splitPerOrderCap` applies only to the platform's own
 * share, never to this one, per P3-2's spec) and its weighted rate, frozen
 * onto `AffiliateCommission.vendorRate`.
 *
 * `rateByProductId` is resolved by the caller: `effectiveVendorAffiliateRate`
 * (lib/affiliate/vendor-extra.ts) needs the vendor's own document and each
 * product's collection ids, both DB reads this dependency-free module does
 * not do, so the caller resolves one rate per distinct product in the
 * consignment and hands the map in.
 *
 * Mirrors `computeConsignmentCommission`'s own loop deliberately: `base`
 * sums every line with a positive rewardable amount regardless of whether
 * ITS OWN rate came back zero, exactly as the platform calculation does, so
 * the two weighted rates are always averages over the same denominator —
 * which is what lets `baseAmount * (platformRate + vendorRate) / 100`
 * reconstruct `platformAmount + vendorAmount` in `computeSyncTarget` above
 * without the two silently drifting apart.
 */
export function computeConsignmentVendorCommission(params: {
  sub: RateConsignmentLike;
  rateByProductId: ReadonlyMap<string, number>;
}): { rawAmount: number; weightedRatePercent: number } {
  let base = 0;
  let earned = 0;
  for (const item of params.sub.items || []) {
    if (!item) continue;
    const lineBase = lineRewardable(item);
    if (lineBase <= 0) continue;
    const rate = Math.max(
      0,
      item.productId ? params.rateByProductId.get(String(item.productId)) ?? 0 : 0,
    );
    base += lineBase;
    earned += lineBase * (rate / 100);
  }
  return {
    rawAmount: roundMoney(earned),
    weightedRatePercent: base > 0 ? (earned / base) * 100 : 0,
  };
}
