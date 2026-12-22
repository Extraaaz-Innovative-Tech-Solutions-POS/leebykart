import { describe, expect, it } from "vitest";
import {
  RfqRuleError,
  assertTransition,
  compareQuotes,
  qcOutcome,
  readyForQc,
  rejectedSampleCharge,
  unitPriceFor,
  validateBands,
} from "@/lib/extraaaz/rfq-rules";

const bands = [
  { minQuantity: 1, unitPricePaise: 450_00 },
  { minQuantity: 100, unitPricePaise: 380_00 },
  { minQuantity: 500, unitPricePaise: 320_00 },
];

describe("RFQ rules", () => {
  it("prices a quantity from its band", () => {
    expect(unitPriceFor(bands, 1)).toBe(450_00);
    expect(unitPriceFor(bands, 99)).toBe(450_00);
    expect(unitPriceFor(bands, 100)).toBe(380_00);
    expect(unitPriceFor(bands, 10_000)).toBe(320_00);
    expect(unitPriceFor([{ minQuantity: 50, unitPricePaise: 1 }], 10)).toBeNull();
  });

  it("rejects bad bands", () => {
    expect(validateBands(bands)).toEqual([]);
    expect(validateBands([])).not.toEqual([]);
    expect(validateBands([{ minQuantity: 10, unitPricePaise: 100 }])).toContain("The first band starts at quantity 1");
    expect(validateBands([{ minQuantity: 1, unitPricePaise: 1.5 }])).toContain("Prices are whole paise above zero");
  });

  it("compares two suppliers on one quantity, cheapest then fastest", () => {
    const rows = compareQuotes(
      [
        { supplierVendorId: "a", bands, leadDays: 30, samplePricePaise: 500_00 },
        { supplierVendorId: "b", bands: [{ minQuantity: 1, unitPricePaise: 370_00 }], leadDays: 20, samplePricePaise: 0 },
        { supplierVendorId: "c", bands: [{ minQuantity: 1, unitPricePaise: 370_00 }], leadDays: 14, samplePricePaise: 0 },
      ],
      200,
    );
    expect(rows.map((r) => r.supplierVendorId)).toEqual(["c", "b", "a"]);
    expect(rows[2]!.totalPaise).toBe(380_00 * 200);
  });

  it("follows the RFQ steps in order", () => {
    expect(() => assertTransition("open", "quoted")).not.toThrow();
    expect(() => assertTransition("quoted", "po_issued")).not.toThrow();
    expect(() => assertTransition("open", "po_issued")).toThrow(RfqRuleError);
    expect(() => assertTransition("dispatched", "cancelled")).toThrow(RfqRuleError);
    expect(() => assertTransition("in_production", "dispatched")).toThrow(RfqRuleError);
  });

  it("charges the rejected-sample share in whole paise", () => {
    expect(rejectedSampleCharge(500_00, 100)).toBe(500_00);
    expect(rejectedSampleCharge(333, 50)).toBe(167);
    expect(rejectedSampleCharge(0, 100)).toBe(0);
  });

  it("needs every stage before QC, and every checklist tick to pass", () => {
    const done = ["material", "cutting", "stitching"].map((stage) => ({ stage: stage as "material", done: true }));
    expect(readyForQc(done)).toBe(false);
    expect(readyForQc([...done, { stage: "branding", done: true }])).toBe(true);
    expect(qcOutcome("pass", [{ ok: true }])).toBe("ready_to_dispatch");
    expect(() => qcOutcome("pass", [{ ok: true }, { ok: false }])).toThrow(RfqRuleError);
    expect(qcOutcome("rework", [])).toBe("in_production");
    expect(qcOutcome("fail", [])).toBe("cancelled");
  });
});
