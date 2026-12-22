import { describe, expect, it } from "vitest";
import { profitAt, rankSuppliers, shelfPrice, suggestPrice } from "@/lib/extraaaz/ai-rules";
import { firstHolder, nextHop } from "@/lib/extraaaz/ticket-route";

const rates = { platformBp: 500, franchiseBp: 300, distributorBp: 200 };

describe("shelfPrice", () => {
  it("rounds up to a price ending in 9", () => {
    expect(shelfPrice(45_000)).toBe(45_900);
    expect(shelfPrice(49_900)).toBe(49_900);
    expect(shelfPrice(123_400)).toBe(129_900);
  });
});

describe("suggestPrice", () => {
  it("uses the network median once there are three sales", () => {
    const s = suggestPrice({ floorPaise: 40_000, recentPricesPaise: [60_000, 50_000, 70_000] });
    expect(s.basis).toBe("network_median");
    expect(s.pricePaise).toBe(60_900);
  });

  it("falls back to the floor plus 25% with too few sales", () => {
    const s = suggestPrice({ floorPaise: 40_000, recentPricesPaise: [90_000] });
    expect(s.basis).toBe("floor_markup");
    expect(s.pricePaise).toBe(50_900);
  });

  it("never goes under the floor or over the ceiling", () => {
    expect(suggestPrice({ floorPaise: 40_000, recentPricesPaise: [10_000, 10_000, 10_000] }).pricePaise).toBeGreaterThanOrEqual(40_000);
    expect(suggestPrice({ floorPaise: 40_000, ceilingPaise: 45_000, recentPricesPaise: [] }).pricePaise).toBe(45_000);
  });
});

describe("profitAt", () => {
  it("splits one unit so the parts add back to the price", () => {
    const p = profitAt({ pricePaise: 118_000, basePricePaise: 60_000, gstRateBp: 1800, rates, hasFranchise: true, hasDistributor: true });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.sellerPaise + p.taxPaise + p.supplierPaise + p.commissionPaise).toBe(118_000);
    expect(p.sellerPaise).toBeGreaterThan(0);
  });

  it("explains a price that cannot cover the supplier", () => {
    const p = profitAt({ pricePaise: 50_000, basePricePaise: 60_000, gstRateBp: 1800, rates, hasFranchise: true, hasDistributor: true });
    expect(p.ok).toBe(false);
  });
});

describe("rankSuppliers", () => {
  const items = [
    { supplierVendorId: "a", supplierName: "A", title: "Cotton kurta blue", categoryIds: ["c1"], basePricePaise: 30_000, gstRateBp: 500, stock: 10 },
    { supplierVendorId: "a", supplierName: "A", title: "Steel bottle", categoryIds: ["c2"], basePricePaise: 20_000, gstRateBp: 1800, stock: 0 },
    { supplierVendorId: "b", supplierName: "B", title: "Silk saree", categoryIds: ["c1"], basePricePaise: 90_000, gstRateBp: 500, stock: 0 },
    { supplierVendorId: "c", supplierName: "C", title: "Phone case", categoryIds: ["c9"], basePricePaise: 5_000, gstRateBp: 1800, stock: 0 },
  ];

  it("puts the category and word match with stock first, one row per supplier", () => {
    const ranked = rankSuppliers({ title: "Blue cotton kurta", categoryId: "c1", targetPricePaise: 40_000 }, items);
    expect(ranked.map((r) => r.supplierVendorId)).toEqual(["a", "b"]);
    expect(ranked[0]!.reason).toContain("Cotton kurta blue");
  });

  it("leaves out suppliers with nothing in common", () => {
    expect(rankSuppliers({ title: "Garden hose", categoryId: "c7" }, items)).toEqual([]);
  });
});

describe("ticket routing", () => {
  const path = ["root", "franchise", "distributor"];
  it("moves one hop up the tree; the root is the platform", () => {
    expect(nextHop(path, "distributor")).toBe("franchise");
    expect(nextHop(path, "franchise")).toBeNull();
    expect(nextHop(path, null)).toBeNull();
  });

  it("starts a seller's ticket at its own branch and a branch's at its parent", () => {
    expect(firstHolder(path)).toBe("distributor");
    expect(firstHolder(["root"])).toBeNull();
    expect(firstHolder(path, "distributor")).toBe("franchise");
    expect(firstHolder(["root", "franchise"], "franchise")).toBeNull();
  });
});
