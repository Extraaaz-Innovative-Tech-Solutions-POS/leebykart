import { splitLine, WaterfallError, type WaterfallRates } from "@/lib/finance/waterfall";

/**
 * The arithmetic behind the AI screens. The numbers a seller acts on come
 * from here, never from a model: the model only explains them.
 */

export interface ProfitInput {
  pricePaise: number;
  basePricePaise: number;
  gstRateBp: number;
  rates: WaterfallRates;
  hasFranchise: boolean;
  hasDistributor: boolean;
}

/** What one unit at `pricePaise` leaves the seller, and where the rest goes (FR-41). */
export function profitAt(input: ProfitInput) {
  try {
    const line = splitLine({
      quantity: 1,
      unitPricePaise: input.pricePaise,
      supplierUnitCostPaise: input.basePricePaise,
      gstRateBp: input.gstRateBp,
      rates: input.rates,
      hasFranchise: input.hasFranchise,
      hasDistributor: input.hasDistributor,
    });
    return {
      ok: true as const,
      sellerPaise: line.sellerPaise,
      marginBp: line.taxablePaise ? Math.round((line.sellerPaise * 10_000) / line.taxablePaise) : 0,
      taxPaise: line.taxPaise,
      supplierPaise: line.supplierPaise,
      commissionPaise: line.platformPaise + line.franchisePaise + line.distributorPaise,
    };
  } catch (error) {
    if (error instanceof WaterfallError) return { ok: false as const, reason: error.message };
    throw error;
  }
}

/** Round up to a shelf price ending in 9 (₹499, ₹1,299). */
export function shelfPrice(paise: number): number {
  const rupees = Math.ceil(paise / 100);
  const step = rupees < 1000 ? 10 : 100;
  return (Math.ceil((rupees + 1) / step) * step - 1) * 100;
}

/**
 * A suggested price: what the network sells this item for, held inside the
 * floor and ceiling; with no sales yet, the floor plus a healthy margin.
 */
export function suggestPrice(input: { floorPaise: number; ceilingPaise?: number | null; recentPricesPaise: readonly number[] }): {
  pricePaise: number;
  basis: "network_median" | "floor_markup";
} {
  const sorted = [...input.recentPricesPaise].filter((p) => p > 0).sort((a, b) => a - b);
  let price: number;
  let basis: "network_median" | "floor_markup";
  if (sorted.length >= 3) {
    price = sorted[Math.floor(sorted.length / 2)]!;
    basis = "network_median";
  } else {
    price = Math.round(input.floorPaise * 1.25);
    basis = "floor_markup";
  }
  price = shelfPrice(Math.max(price, input.floorPaise));
  if (input.ceilingPaise && price > input.ceilingPaise) price = Math.max(input.floorPaise, input.ceilingPaise);
  return { pricePaise: price, basis };
}

const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );

export interface SourcingItem {
  supplierVendorId: string;
  supplierName: string;
  title: string;
  categoryIds: string[];
  basePricePaise: number;
  gstRateBp: number;
  stock: number;
}

/**
 * Rank suppliers for an unlisted request (AI-4): category fit, words in
 * common with what was asked for, a price that can meet the target, and
 * stock on hand. One row per supplier, best item first.
 */
export function rankSuppliers(
  request: { title: string; description?: string | null; categoryId?: string | null; targetPricePaise?: number | null },
  items: readonly SourcingItem[],
  limit = 5,
) {
  const asked = words(`${request.title} ${request.description ?? ""}`);
  const best = new Map<string, { supplierVendorId: string; name: string; score: number; reason: string }>();
  for (const item of items) {
    let score = 0;
    const reasons: string[] = [];
    if (request.categoryId && item.categoryIds.includes(request.categoryId)) {
      score += 40;
      reasons.push("same category");
    }
    const have = words(item.title);
    const common = [...asked].filter((w) => have.has(w));
    if (common.length) {
      score += Math.min(30, common.length * 10);
      reasons.push(`matches “${common.slice(0, 3).join(", ")}”`);
    }
    if (score === 0) continue;
    if (request.targetPricePaise) {
      const landed = Math.round(item.basePricePaise * (1 + item.gstRateBp / 10_000));
      if (landed <= request.targetPricePaise) {
        score += 20;
        reasons.push("cost fits the target price");
      } else if (landed <= request.targetPricePaise * 1.2) {
        score += 8;
        reasons.push("cost close to the target");
      }
    }
    if (item.stock > 0) {
      score += 10;
      reasons.push("has stock");
    }
    const prev = best.get(item.supplierVendorId);
    if (!prev || score > prev.score) {
      best.set(item.supplierVendorId, {
        supplierVendorId: item.supplierVendorId,
        name: item.supplierName,
        score,
        reason: `${item.title}: ${reasons.join(", ")}`,
      });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
