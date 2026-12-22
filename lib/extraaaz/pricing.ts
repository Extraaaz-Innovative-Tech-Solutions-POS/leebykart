import { splitLine, type WaterfallRates } from "@/lib/finance/waterfall";

/**
 * The lowest GST-inclusive unit price a seller may list at (FR-9): it must
 * keep the supplier's markup floor and leave every commission payable, so the
 * seller's share is never negative.
 */
export function priceFloorPaise(input: {
  basePricePaise: number;
  gstRateBp: number;
  markupBp: number;
  rates: WaterfallRates;
}): number {
  const { basePricePaise: base, gstRateBp, markupBp, rates } = input;
  const commissionBp = rates.platformBp + rates.franchiseBp + rates.distributorBp;
  if (commissionBp >= 10_000) throw new Error("Commissions take the whole price");
  const byMarkup = Math.ceil((base * (10_000 + markupBp)) / 10_000);
  const byCommission = Math.ceil((base * 10_000) / (10_000 - commissionBp));
  const taxable = Math.max(byMarkup, byCommission);
  let gross = Math.ceil((taxable * (10_000 + gstRateBp)) / 10_000);
  // The estimate ignores rounding in the GST carve-out and the floored
  // commissions; settle on the exact lowest price that still splits.
  for (let i = 0; i < 1000 && !fits(gross, base, gstRateBp, rates, byMarkup); i++) gross += 1;
  for (let i = 0; i < 1000 && gross > 0 && fits(gross - 1, base, gstRateBp, rates, byMarkup); i++) gross -= 1;
  return gross;
}

function fits(gross: number, base: number, gstRateBp: number, rates: WaterfallRates, minTaxable: number) {
  try {
    const line = splitLine({ quantity: 1, unitPricePaise: gross, supplierUnitCostPaise: base, gstRateBp, rates });
    return line.taxablePaise >= minTaxable;
  } catch {
    return false;
  }
}

export class PriceRuleError extends Error {}

/** Refuse a listing price under the floor or over the ceiling. */
export function assertListingPrice(pricePaise: number, floorPaise: number, ceilingPaise?: number | null) {
  if (!Number.isInteger(pricePaise) || pricePaise <= 0) throw new PriceRuleError("The price must be a whole number of paise");
  if (pricePaise < floorPaise) {
    throw new PriceRuleError(`The price is under the floor of ₹${(floorPaise / 100).toFixed(2)}`);
  }
  if (ceilingPaise != null && pricePaise > ceilingPaise) {
    throw new PriceRuleError(`The price is over the MRP of ₹${(ceilingPaise / 100).toFixed(2)}`);
  }
}

/** Whether an organisation path may see an item under its visibility rule (FR-8). */
export function visibleTo(
  visibility: { mode?: string | null; organisationIds?: readonly string[] | null } | null | undefined,
  orgPath: readonly string[],
): boolean {
  const mode = visibility?.mode ?? "all";
  const ids = new Set((visibility?.organisationIds ?? []).map(String));
  const hit = orgPath.some((id) => ids.has(String(id)));
  if (mode === "only") return hit;
  if (mode === "except") return !hit;
  return true;
}

/** The categories a branch may list from: each tier can only narrow its parent's set. */
export function allowedCategories(chain: ReadonlyArray<readonly string[] | null | undefined>): Set<string> | null {
  let allowed: Set<string> | null = null as Set<string> | null;
  for (const own of chain) {
    if (!own || own.length === 0) continue;
    const next = new Set<string>(own.map(String));
    const current: Set<string> | null = allowed;
    allowed = current ? new Set<string>([...current].filter((id: string) => next.has(id))) : next;
  }
  return allowed;
}
