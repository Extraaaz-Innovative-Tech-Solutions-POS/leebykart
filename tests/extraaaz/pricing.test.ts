import { describe, expect, it } from "vitest";
import { splitLine } from "@/lib/finance/waterfall";
import { allowedCategories, assertListingPrice, priceFloorPaise, PriceRuleError, visibleTo } from "@/lib/extraaaz/pricing";

const rates = { platformBp: 500, franchiseBp: 300, distributorBp: 200 };

describe("price floor", () => {
  it("clears the supplier markup and every commission", () => {
    const floor = priceFloorPaise({ basePricePaise: 1000_00, gstRateBp: 1800, markupBp: 1000, rates });
    const line = splitLine({ quantity: 1, unitPricePaise: floor, supplierUnitCostPaise: 1000_00, gstRateBp: 1800, rates });
    expect(line.sellerPaise).toBeGreaterThanOrEqual(0);
    expect(line.taxablePaise).toBeGreaterThanOrEqual(1100_00);
    // One paisa under the floor fails one of the two rules.
    const under = floor - 1;
    let failed = false;
    try {
      const l = splitLine({ quantity: 1, unitPricePaise: under, supplierUnitCostPaise: 1000_00, gstRateBp: 1800, rates });
      failed = l.taxablePaise < 1100_00;
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
  });

  it("is set by commissions when they exceed the markup", () => {
    const heavy = { platformBp: 1500, franchiseBp: 500, distributorBp: 500 };
    const floor = priceFloorPaise({ basePricePaise: 500_00, gstRateBp: 500, markupBp: 1000, rates: heavy });
    const line = splitLine({ quantity: 1, unitPricePaise: floor, supplierUnitCostPaise: 500_00, gstRateBp: 500, rates: heavy });
    expect(line.sellerPaise).toBeGreaterThanOrEqual(0);
    expect(() => splitLine({ quantity: 1, unitPricePaise: floor - 1, supplierUnitCostPaise: 500_00, gstRateBp: 500, rates: heavy })).toThrow();
  });

  it("refuses prices under the floor or over the MRP", () => {
    expect(() => assertListingPrice(999, 1000)).toThrow(PriceRuleError);
    expect(() => assertListingPrice(1500, 1000, 1400)).toThrow(PriceRuleError);
    expect(() => assertListingPrice(1200, 1000, 1400)).not.toThrow();
    expect(() => assertListingPrice(12.5, 10)).toThrow(PriceRuleError);
  });
});

describe("visibility", () => {
  it("applies all / only / except against the whole path", () => {
    expect(visibleTo(undefined, ["p", "f1"])).toBe(true);
    expect(visibleTo({ mode: "only", organisationIds: ["f1"] }, ["p", "f1", "d1"])).toBe(true);
    expect(visibleTo({ mode: "only", organisationIds: ["f2"] }, ["p", "f1", "d1"])).toBe(false);
    expect(visibleTo({ mode: "except", organisationIds: ["d1"] }, ["p", "f1", "d1"])).toBe(false);
    expect(visibleTo({ mode: "except", organisationIds: ["d2"] }, ["p", "f1", "d1"])).toBe(true);
  });

  it("lets each tier only narrow its parent's categories", () => {
    expect(allowedCategories([[], null])).toBeNull();
    expect([...allowedCategories([["a", "b", "c"], ["b", "c", "z"]])!].sort()).toEqual(["b", "c"]);
    expect([...allowedCategories([[], ["x"]])!]).toEqual(["x"]);
  });
});
