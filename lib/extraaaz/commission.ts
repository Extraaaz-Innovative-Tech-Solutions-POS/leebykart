import type { WaterfallRates } from "@/lib/finance/waterfall";

/**
 * Which rates apply to a line (CM-1–CM-3), without a database.
 *
 * A plan is percent, slab, or category based, with optional per-supplier
 * overrides. Precedence, most specific first: supplier override, category
 * rate, the slab the line's value falls in, the plan's base rates. A child
 * organisation's own rate (set by its parent) replaces the plan's rate for
 * its tier, but only inside the band the plan allows (FR-9).
 */

export type PlanType = "percent" | "slab" | "category";

export interface RateSet {
  platformBp?: number;
  franchiseBp?: number;
  distributorBp?: number;
}

export interface Band {
  minBp: number;
  maxBp: number;
}

export interface CommissionPlanRules {
  type: PlanType;
  base: Required<RateSet>;
  slabs?: Array<{ minPaise: number } & RateSet>;
  categories?: Array<{ categoryId: string } & RateSet>;
  suppliers?: Array<{ supplierVendorId: string } & RateSet>;
  bands: { franchise: Band; distributor: Band };
}

export class CommissionRuleError extends Error {}

function merge(base: Required<RateSet>, over?: RateSet): Required<RateSet> {
  if (!over) return base;
  return {
    platformBp: over.platformBp ?? base.platformBp,
    franchiseBp: over.franchiseBp ?? base.franchiseBp,
    distributorBp: over.distributorBp ?? base.distributorBp,
  };
}

export function resolveRates(
  plan: CommissionPlanRules,
  line: { linePaise: number; categoryIds?: readonly string[]; supplierVendorId?: string | null },
  own: { franchiseRateBp?: number | null; distributorRateBp?: number | null } = {},
): WaterfallRates {
  let rates = plan.base;
  if (plan.type === "slab" && plan.slabs?.length) {
    const slab = [...plan.slabs].sort((a, b) => b.minPaise - a.minPaise).find((s) => line.linePaise >= s.minPaise);
    rates = merge(rates, slab);
  }
  if (plan.type === "category" && plan.categories?.length && line.categoryIds?.length) {
    const match = plan.categories.find((c) => line.categoryIds!.includes(c.categoryId));
    rates = merge(rates, match);
  }
  if (line.supplierVendorId) {
    rates = merge(rates, plan.suppliers?.find((s) => s.supplierVendorId === line.supplierVendorId));
  }
  if (own.franchiseRateBp != null && withinBand(own.franchiseRateBp, plan.bands.franchise)) {
    rates = { ...rates, franchiseBp: own.franchiseRateBp };
  }
  if (own.distributorRateBp != null && withinBand(own.distributorRateBp, plan.bands.distributor)) {
    rates = { ...rates, distributorBp: own.distributorRateBp };
  }
  return rates;
}

export function withinBand(rateBp: number, band: Band) {
  return Number.isInteger(rateBp) && rateBp >= band.minBp && rateBp <= band.maxBp;
}

/** Reject a child rate outside its parent's band (FR-9). */
export function assertWithinBand(tier: "franchise" | "distributor", rateBp: number, plan: Pick<CommissionPlanRules, "bands">) {
  const band = plan.bands[tier];
  if (!withinBand(rateBp, band)) {
    throw new CommissionRuleError(`A ${tier} rate must be between ${band.minBp / 100}% and ${band.maxBp / 100}%`);
  }
}

/** Plan sanity: every rate a whole number of basis points, bases inside their bands, total under 100%. */
export function validatePlan(plan: CommissionPlanRules): string[] {
  const problems: string[] = [];
  const check = (label: string, r: RateSet) => {
    for (const [k, v] of Object.entries(r)) {
      if (v === undefined || k === "minPaise" || k === "categoryId" || k === "supplierVendorId") continue;
      if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 10_000) problems.push(`${label}: ${k} must be 0–10000 bp`);
    }
    const total = (r.platformBp ?? plan.base.platformBp) + (r.franchiseBp ?? plan.base.franchiseBp) + (r.distributorBp ?? plan.base.distributorBp);
    if (total >= 10_000) problems.push(`${label}: commissions take the whole price`);
  };
  check("Base", plan.base);
  plan.slabs?.forEach((s, i) => check(`Slab ${i + 1}`, s));
  plan.categories?.forEach((c, i) => check(`Category ${i + 1}`, c));
  plan.suppliers?.forEach((s, i) => check(`Supplier ${i + 1}`, s));
  for (const tier of ["franchise", "distributor"] as const) {
    const band = plan.bands[tier];
    if (band.minBp > band.maxBp) problems.push(`${tier} band minimum is above its maximum`);
    const base = tier === "franchise" ? plan.base.franchiseBp : plan.base.distributorBp;
    if (!withinBand(base, band)) problems.push(`${tier} base rate is outside its band`);
  }
  return problems;
}
