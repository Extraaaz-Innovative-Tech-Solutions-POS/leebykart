import "server-only";
import type { AffiliateVendorExtraSettings } from "@/lib/affiliate/settings";

/** A vendor's own rate for one product it sells, overriding its base `extraRate`. */
export interface VendorAffiliateProductOverride {
  productId: string;
  rate: number;
}

/** A vendor's own rate for every product it has in one collection. */
export interface VendorAffiliateCollectionOverride {
  collectionId: string;
  rate: number;
}

/**
 * A scheduled future value for the base `{enabled, extraRate}` pair —
 * created only by a decrease or an opt-out (D2/P3-1's TikTok-Shop-style
 * notice). `rate` is the value that lands once `effectiveAt` passes; `0`
 * means the vendor opted all the way out, since "no extra" and "0% extra"
 * pay affiliates identically. An increase never creates one: it applies at
 * once, so there is nothing to wait for.
 */
export interface VendorAffiliatePendingChange {
  rate: number;
  effectiveAt: Date;
}

/** `Vendor.affiliate`, exactly as the spec's data model names it. */
export interface VendorAffiliateSettings {
  enabled: boolean;
  extraRate: number;
  productOverrides: VendorAffiliateProductOverride[];
  collectionOverrides: VendorAffiliateCollectionOverride[];
  pendingChange?: VendorAffiliatePendingChange | null;
}

export const MAX_VENDOR_AFFILIATE_PRODUCT_OVERRIDES = 200;
export const MAX_VENDOR_AFFILIATE_COLLECTION_OVERRIDES = 50;

function defaultVendorAffiliateSettings(): VendorAffiliateSettings {
  return {
    enabled: false,
    extraRate: 0,
    productOverrides: [],
    collectionOverrides: [],
    pendingChange: null,
  };
}

/**
 * Reads a lean/hydrated `Vendor.affiliate` (whose `pendingChange.effectiveAt`
 * may have arrived as a string over JSON, or be absent entirely) into the
 * shape every function below expects.
 */
export function normalizeVendorAffiliateSettings(
  raw: Partial<VendorAffiliateSettings> | null | undefined,
): VendorAffiliateSettings {
  const pending = raw?.pendingChange;
  return {
    enabled: Boolean(raw?.enabled),
    extraRate: Number.isFinite(raw?.extraRate) ? Number(raw?.extraRate) : 0,
    productOverrides: Array.isArray(raw?.productOverrides)
      ? raw.productOverrides.map((o) => ({
          productId: String(o.productId),
          rate: Number(o.rate) || 0,
        }))
      : [],
    collectionOverrides: Array.isArray(raw?.collectionOverrides)
      ? raw.collectionOverrides.map((o) => ({
          collectionId: String(o.collectionId),
          rate: Number(o.rate) || 0,
        }))
      : [],
    pendingChange: pending
      ? { rate: Number(pending.rate) || 0, effectiveAt: new Date(pending.effectiveAt) }
      : null,
  };
}

/**
 * The base `{enabled, extraRate}` in force at `at`, honouring a pending
 * change that has already arrived. Pure read-time evaluation — nothing here
 * writes the stored document back, so a notice period that elapsed between
 * saves is simply resolved the next time anything reads or plans a change
 * (see `planVendorAffiliateBaseChange`). `pendingChange` in the result is
 * `null` once it is in force, so a caller never displays a "pending" change
 * that already happened.
 */
function resolveBaseAt(
  affiliate: VendorAffiliateSettings,
  at: Date,
): { enabled: boolean; extraRate: number; pendingChange: VendorAffiliatePendingChange | null } {
  const pending = affiliate.pendingChange ?? null;
  if (pending && at.getTime() >= new Date(pending.effectiveAt).getTime()) {
    return { enabled: pending.rate > 0, extraRate: pending.rate, pendingChange: null };
  }
  return { enabled: affiliate.enabled, extraRate: affiliate.extraRate, pendingChange: pending };
}

/**
 * What the vendor's settings card and the admin's read-only view should show
 * right now (or at some other `at`): the base state resolved as of that
 * moment, the overrides as stored, and the pending change only when it is
 * still in the future — the exact shape a "drops to 3% on 18 Nov" line needs.
 */
export function resolveVendorAffiliateDisplay(
  affiliate: VendorAffiliateSettings | null | undefined,
  at: Date = new Date(),
): VendorAffiliateSettings {
  const current = affiliate ?? defaultVendorAffiliateSettings();
  const base = resolveBaseAt(current, at);
  return {
    enabled: base.enabled,
    extraRate: base.extraRate,
    productOverrides: current.productOverrides,
    collectionOverrides: current.collectionOverrides,
    pendingChange: base.pendingChange,
  };
}

/**
 * The vendor-funded extra rate in force for one order line, at the moment
 * named by `at` — P3-2's input to `vendorAmount = Σ line base × vendorRate`.
 * Always pass the order's own `createdAt`, never "now": D2/P3-1's notice
 * rule means the rate an order earns is frozen at the moment it was placed.
 *
 * Precedence: a product override wins outright; failing that, the highest
 * rate among any matching collection overrides (the most generous one — a
 * vendor who put a product in two overridden collections most likely meant
 * the better one to apply, and nothing in the spec orders collections
 * against each other); failing that, the base extra rate, which is 0
 * whenever the vendor is not enabled at `at`.
 */
export function effectiveVendorAffiliateRate(
  vendor: { affiliate?: VendorAffiliateSettings | null } | null | undefined,
  productId: string | null | undefined,
  collectionIds: string[] | null | undefined,
  at: Date = new Date(),
): number {
  const raw = vendor?.affiliate;
  if (!raw) return 0;
  const affiliate = normalizeVendorAffiliateSettings(raw);
  const base = resolveBaseAt(affiliate, at);
  if (!base.enabled) return 0;

  if (productId) {
    const override = affiliate.productOverrides.find(
      (o) => o.productId === String(productId),
    );
    if (override) return override.rate;
  }

  if (collectionIds?.length) {
    const ids = new Set(collectionIds.map(String));
    const matches = affiliate.collectionOverrides.filter((o) => ids.has(o.collectionId));
    if (matches.length) return Math.max(...matches.map((m) => m.rate));
  }

  return base.extraRate;
}

/**
 * Decides how a vendor's requested `{enabled, extraRate}` lands, against
 * whatever is currently stored (which may itself carry an already-due
 * pending change — resolved first, so a save made after a notice period
 * elapsed starts from the right baseline).
 *
 * An increase, or opting in, applies at once and clears any pending
 * decrease it supersedes. A decrease, or opting out, is deferred:
 * `pendingChange = { rate: desiredRate, effectiveAt: now + decreaseNoticeDays }`,
 * and the OLD terms keep applying (both for display and for
 * `effectiveVendorAffiliateRate`) until that date arrives.
 *
 * Only the base pair is covered — product/collection overrides apply at
 * once regardless of direction: the data model carries exactly one
 * `pendingChange`, not one per override, and nothing names a per-override
 * effective date.
 */
export function planVendorAffiliateBaseChange(
  current: VendorAffiliateSettings,
  desired: { enabled: boolean; extraRate: number },
  decreaseNoticeDays: number,
  now: Date = new Date(),
): { enabled: boolean; extraRate: number; pendingChange: VendorAffiliatePendingChange | null } {
  const resolved = resolveBaseAt(current, now);
  const currentRate = resolved.enabled ? resolved.extraRate : 0;
  const desiredRate = desired.enabled ? desired.extraRate : 0;

  if (desiredRate >= currentRate) {
    return { enabled: desired.enabled, extraRate: desired.extraRate, pendingChange: null };
  }

  const effectiveAt = new Date(now.getTime() + decreaseNoticeDays * 24 * 60 * 60 * 1000);
  return {
    enabled: resolved.enabled,
    extraRate: resolved.extraRate,
    pendingChange: { rate: desiredRate, effectiveAt },
  };
}

/**
 * Validates a vendor's requested settings against the admin's `vendorExtra`
 * rule (on/off, the allowed rate band, the override caps). Returns the
 * field paths that failed — the base rate only when the vendor is asking to
 * be enabled (an opt-out's rate of 0 is always valid, it is not a rate
 * claim), every override's own rate against the same band, and the two
 * count caps. The caller rejects the whole request on any error: a vendor
 * settings save is small and atomic, there is no sensible "drop the bad
 * override and keep the rest" here.
 */
export function validateVendorAffiliateInput(
  input: {
    enabled: boolean;
    extraRate: number;
    productOverrides: VendorAffiliateProductOverride[];
    collectionOverrides: VendorAffiliateCollectionOverride[];
  },
  vendorExtra: AffiliateVendorExtraSettings,
): string[] {
  const errors: string[] = [];
  const { minRate, maxRate } = vendorExtra;
  const inRange = (rate: number) => Number.isFinite(rate) && rate >= minRate && rate <= maxRate;

  if (input.enabled && !inRange(input.extraRate)) {
    errors.push("extraRate");
  }
  if (input.productOverrides.length > MAX_VENDOR_AFFILIATE_PRODUCT_OVERRIDES) {
    errors.push("productOverrides");
  }
  if (input.collectionOverrides.length > MAX_VENDOR_AFFILIATE_COLLECTION_OVERRIDES) {
    errors.push("collectionOverrides");
  }
  input.productOverrides.forEach((o, index) => {
    if (!inRange(o.rate)) errors.push(`productOverrides[${index}]`);
  });
  input.collectionOverrides.forEach((o, index) => {
    if (!inRange(o.rate)) errors.push(`collectionOverrides[${index}]`);
  });
  return errors;
}
