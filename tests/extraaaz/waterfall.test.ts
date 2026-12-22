import { describe, expect, it } from "vitest";
import { LEDGER_ACCOUNT } from "@/lib/finance/accounts";
import {
  codRemittancePostings,
  reversalPostings,
  rtoChargePostings,
  salePostings,
  sampleChargePostings,
  splitLine,
  splitOrder,
  trialBalance,
  walletBalance,
  withdrawalPostings,
  WaterfallError,
  type NetworkPostingDraft,
  type WaterfallLineInput,
} from "@/lib/finance/waterfall";
import { buildInvoice, commissionGst, invoiceNumber, splitGst, stateCode } from "@/lib/extraaaz/gst";
import { assertWithinBand, resolveRates, validatePlan, type CommissionPlanRules } from "@/lib/extraaaz/commission";
import { DEMO_COMMISSION_PLAN } from "@/lib/extraaaz/policy";

const rates = { platformBp: 500, franchiseBp: 300, distributorBp: 200 };
const kurta: WaterfallLineInput = { quantity: 2, unitPricePaise: 999_00, supplierUnitCostPaise: 520_00, gstRateBp: 500, rates };
const mug: WaterfallLineInput = { quantity: 3, unitPricePaise: 333_33, supplierUnitCostPaise: 150_00, gstRateBp: 1800, rates };
const parties = (order: ReturnType<typeof splitOrder>) => ({
  supplier: [{ id: "sup1", paise: order.lines[0]!.supplierPaise }, ...(order.lines[1] ? [{ id: "sup2", paise: order.lines[1].supplierPaise }] : [])],
  franchiseId: "fr1",
  distributorId: "di1",
  sellerId: "se1",
});

function balanced(postings: NetworkPostingDraft[]) {
  const sum = [...trialBalance(postings).values()].reduce((s, v) => s + v, 0);
  expect(sum).toBe(0);
}

describe("waterfall split (CM-5)", () => {
  it("every share plus tax and shipping equals what the buyer paid", () => {
    for (const shipping of [0, 49_00, 1]) {
      const order = splitOrder([kurta, mug], shipping);
      const t = order.totals;
      expect(t.supplierPaise + t.franchisePaise + t.distributorPaise + t.sellerPaise + t.platformPaise + t.taxPaise + t.shippingPaise).toBe(
        t.totalPaise,
      );
      expect(t.totalPaise).toBe(2 * 999_00 + 3 * 333_33 + shipping);
    }
  });

  it("holds for many awkward prices", () => {
    for (let price = 101; price < 500_00; price += 977) {
      const line = splitLine({ quantity: 7, unitPricePaise: price + 30_00, supplierUnitCostPaise: Math.floor(price / 2), gstRateBp: 1200, rates });
      expect(
        line.supplierPaise + line.franchisePaise + line.distributorPaise + line.sellerPaise + line.platformPaise + line.taxPaise,
      ).toBe(line.grossPaise);
      expect(Object.values(line).every((v) => Number.isInteger(v) && v >= 0)).toBe(true);
    }
  });

  it("refuses a price that does not cover cost and commission", () => {
    expect(() => splitLine({ ...kurta, unitPricePaise: 500_00 })).toThrow(WaterfallError);
    expect(() => splitLine({ ...kurta, unitPricePaise: 10.5 })).toThrow(WaterfallError);
  });

  it("drops a tier's share when the seller has no such tier", () => {
    const line = splitLine({ ...kurta, hasDistributor: false });
    expect(line.distributorPaise).toBe(0);
  });
});

describe("paisa fixture pack (BO-6)", () => {
  it("prepaid order: postings balance and each wallet gets its share", () => {
    const order = splitOrder([kurta, mug], 49_00);
    const sale = salePostings("o1", order, parties(order), "prepaid");
    balanced(sale);
    expect(trialBalance(sale).get(LEDGER_ACCOUNT.CASH_GATEWAY)).toBe(order.totals.totalPaise);
    expect(walletBalance(sale, { kind: "seller", id: "se1" })).toBe(order.totals.sellerPaise);
    expect(walletBalance(sale, { kind: "franchise", id: "fr1" })).toBe(order.totals.franchisePaise);
    expect(walletBalance(sale, { kind: "supplier", id: "sup2" })).toBe(order.lines[1]!.supplierPaise);
  });

  it("COD order: receivable clears on remittance", () => {
    const order = splitOrder([kurta], 0);
    const sale = salePostings("o2", order, parties(order), "cod");
    const remit = codRemittancePostings("o2", order.totals.totalPaise, "REM-1");
    const all = [...sale, ...remit];
    balanced(all);
    expect(trialBalance(all).get(LEDGER_ACCOUNT.COD_RECEIVABLE)).toBe(0);
    expect(trialBalance(all).get(LEDGER_ACCOUNT.CASH_BANK)).toBe(order.totals.totalPaise);
  });

  it("full refund reverses every share to zero", () => {
    const order = splitOrder([kurta, mug], 49_00);
    const sale = salePostings("o3", order, parties(order), "prepaid");
    const all = [...sale, ...reversalPostings(sale, "refund", "r1")];
    balanced(all);
    for (const value of trialBalance(all).values()) expect(value).toBe(0);
    expect(walletBalance(all, { kind: "seller", id: "se1" })).toBe(0);
  });

  it("partial return reverses exactly the fraction, to the paisa", () => {
    const order = splitOrder([mug], 0);
    const sale = salePostings("o4", order, parties(order), "prepaid");
    const back = reversalPostings(sale, "return", "r2", 3333);
    const total = sale.reduce((s, p) => s + p.amountPaise, 0);
    expect(back.reduce((s, p) => s + p.amountPaise, 0)).toBe(Math.floor((total * 3333) / 10_000));
    balanced([...sale, ...back]);
  });

  it("RTO reverses every wallet and charges the seller the shipping", () => {
    const order = splitOrder([kurta], 60_00);
    const sale = salePostings("o5", order, parties(order), "cod");
    const all = [...sale, ...reversalPostings(sale, "rto", "rto1"), ...rtoChargePostings("o5", "se1", 120_00)];
    balanced(all);
    expect(walletBalance(all, { kind: "seller", id: "se1" })).toBe(-120_00);
    expect(walletBalance(all, { kind: "supplier", id: "sup1" })).toBe(0);
    expect(trialBalance(all).get(LEDGER_ACCOUNT.COD_RECEIVABLE)).toBe(0);
  });

  it("withdrawal hold, payout and release keep the wallet right", () => {
    const order = splitOrder([kurta], 0);
    const sale = salePostings("o6", order, parties(order), "prepaid");
    const seller = { kind: "seller" as const, id: "se1" };
    const held = [...sale, ...withdrawalPostings("w1", seller, 100_00, "hold")];
    expect(walletBalance(held, seller)).toBe(order.totals.sellerPaise - 100_00);
    const released = [...held, ...withdrawalPostings("w1", seller, 100_00, "released")];
    expect(walletBalance(released, seller)).toBe(order.totals.sellerPaise);
    const paid = [...held, ...withdrawalPostings("w1", seller, 100_00, "paid")];
    balanced(paid);
    expect(trialBalance(paid).get(LEDGER_ACCOUNT.WALLET_HOLD)).toBe(0);
  });

  it("rejected sample moves money from the requester to the supplier", () => {
    const p = sampleChargePostings("s1", { kind: "seller", id: "se1" }, "sup1", 250_00);
    expect(walletBalance(p, { kind: "seller", id: "se1" })).toBe(-250_00);
    expect(walletBalance(p, { kind: "supplier", id: "sup1" })).toBe(250_00);
  });

  it("posting keys are stable so a replay cannot double post", () => {
    const order = splitOrder([kurta], 0);
    const a = salePostings("o7", order, parties(order), "prepaid").map((p) => p.key);
    const b = salePostings("o7", order, parties(order), "prepaid").map((p) => p.key);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
  });
});

describe("GST documents (FR-32)", () => {
  it("splits intra-state into CGST and SGST and inter-state into IGST", () => {
    expect(splitGst(1001, "27", "27")).toEqual({ cgstPaise: 501, sgstPaise: 500, igstPaise: 0 });
    expect(splitGst(1001, "27", "07")).toEqual({ cgstPaise: 0, sgstPaise: 0, igstPaise: 1001 });
    expect(stateCode("Maharashtra")).toBe("27");
    expect(stateCode("07AAAAA0000A1Z5")).toBe("07");
  });

  it("invoice totals equal the lines", () => {
    const inv = buildInvoice({
      number: invoiceNumber("LBK", new Date("2026-05-02"), 12),
      date: new Date("2026-05-02"),
      seller: { name: "Seller", gstin: null, stateCode: "27" },
      buyer: { name: "Buyer", stateCode: "27" },
      lines: [
        { description: "Kurta", hsn: "6211", quantity: 2, grossPaise: 1998_00, gstRateBp: 500 },
        { description: "Mug", hsn: "6912", quantity: 3, grossPaise: 999_99, gstRateBp: 1800 },
      ],
    });
    expect(inv.number).toBe("LBK/2026-27/000012");
    expect(inv.totals.taxablePaise + inv.totals.taxPaise).toBe(inv.totals.grossPaise);
    expect(inv.totals.cgstPaise + inv.totals.sgstPaise + inv.totals.igstPaise).toBe(inv.totals.taxPaise);
    expect(commissionGst(10_000, 1800, "27", "07").igstPaise).toBe(1800);
  });
});

describe("commission plans (CM-1–CM-3, FR-9)", () => {
  const plan: CommissionPlanRules = {
    type: "slab",
    base: { platformBp: 500, franchiseBp: 300, distributorBp: 200 },
    slabs: [{ minPaise: 5000_00, platformBp: 400 }],
    suppliers: [{ supplierVendorId: "sup9", platformBp: 700 }],
    bands: { franchise: DEMO_COMMISSION_PLAN.bands.franchise, distributor: DEMO_COMMISSION_PLAN.bands.distributor },
  };

  it("picks the most specific rate", () => {
    expect(resolveRates(plan, { linePaise: 100_00 }).platformBp).toBe(500);
    expect(resolveRates(plan, { linePaise: 6000_00 }).platformBp).toBe(400);
    expect(resolveRates(plan, { linePaise: 6000_00, supplierVendorId: "sup9" }).platformBp).toBe(700);
    expect(resolveRates(plan, { linePaise: 1 }, { distributorRateBp: 350 }).distributorBp).toBe(350);
    expect(resolveRates(plan, { linePaise: 1 }, { distributorRateBp: 900 }).distributorBp).toBe(200);
  });

  it("rejects a child rate outside the band and a broken plan", () => {
    expect(() => assertWithinBand("distributor", 401, plan)).toThrow();
    expect(() => assertWithinBand("franchise", 600, plan)).not.toThrow();
    expect(validatePlan(plan)).toEqual([]);
    expect(validatePlan({ ...plan, base: { platformBp: 9000, franchiseBp: 700, distributorBp: 500 } }).length).toBeGreaterThan(0);
  });
});
