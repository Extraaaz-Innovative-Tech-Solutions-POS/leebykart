import { describe, expect, it } from "vitest";
import {
  allocateLines,
  codAgeBucket,
  networkStatusFor,
  pickCourier,
  pincodeDistance,
  pincodeOf,
  rtoScore,
  type WarehouseStock,
} from "@/lib/extraaaz/logistics-core";
import {
  buildDelhiveryShipment,
  delhiveryCreateBody,
  isNdrScan,
  normalizeDelhiveryStatus,
} from "@/lib/shipping/carriers/delhivery-format";

const warehouse = (id: string, pincode: string, stock: Record<string, number>, supplier = "s1", priority = 100): WarehouseStock => ({
  locationId: id,
  supplierVendorId: supplier,
  pincode,
  priority,
  stock,
});

describe("pincodes", () => {
  it("reads a pincode out of a free-text address", () => {
    expect(pincodeOf("Plot 4, MIDC, Pune 411019")).toBe("411019");
    expect(pincodeOf("no pin here")).toBeNull();
  });

  it("ranks a shared prefix nearer than a distant zone", () => {
    expect(pincodeDistance("411019", "411019")).toBe(0);
    expect(pincodeDistance("411019", "411045")).toBeLessThan(pincodeDistance("411019", "110001"));
    expect(pincodeDistance("400001", "411001")).toBeLessThan(pincodeDistance("400001", "560001"));
  });
});

describe("allocation", () => {
  it("picks the nearest warehouse that can fill the line", () => {
    const result = allocateLines(
      [{ index: 0, stockKey: "p1", supplierVendorId: "s1", quantity: 2 }],
      [warehouse("delhi", "110001", { p1: 10 }), warehouse("pune", "411001", { p1: 10 })],
      "411045",
    );
    expect(result.assignments).toEqual([{ index: 0, locationId: "pune" }]);
    expect(result.short).toEqual([]);
  });

  it("splits an order across warehouses when one cannot fill everything", () => {
    const result = allocateLines(
      [
        { index: 0, stockKey: "p1", supplierVendorId: "s1", quantity: 3 },
        { index: 1, stockKey: "p2", supplierVendorId: "s1", quantity: 1 },
      ],
      [warehouse("pune", "411001", { p1: 5 }), warehouse("delhi", "110001", { p2: 4 })],
      "411045",
    );
    expect(result.assignments).toEqual([
      { index: 0, locationId: "pune" },
      { index: 1, locationId: "delhi" },
    ]);
  });

  it("keeps lines together where a warehouse already ships the order", () => {
    const result = allocateLines(
      [
        { index: 0, stockKey: "p1", supplierVendorId: "s1", quantity: 2 },
        { index: 1, stockKey: "p2", supplierVendorId: "s1", quantity: 1 },
      ],
      [warehouse("far", "110001", { p1: 5, p2: 5 }), warehouse("near", "411001", { p2: 5 })],
      "411045",
    );
    expect(result.assignments.map((a) => a.locationId)).toEqual(["far", "far"]);
  });

  it("never gives stock twice and reports what is short", () => {
    const result = allocateLines(
      [
        { index: 0, stockKey: "p1", supplierVendorId: "s1", quantity: 4 },
        { index: 1, stockKey: "p1", supplierVendorId: "s1", quantity: 4 },
      ],
      [warehouse("pune", "411001", { p1: 5 })],
      "411045",
    );
    expect(result.short).toEqual([1]);
  });

  it("only uses the line's own supplier", () => {
    const result = allocateLines(
      [{ index: 0, stockKey: "p1", supplierVendorId: "s2", quantity: 1 }],
      [warehouse("pune", "411001", { p1: 5 }, "s1")],
      "411045",
    );
    expect(result.short).toEqual([0]);
  });
});

describe("RTO score", () => {
  it("scores a thin COD order as high risk, with reasons", () => {
    const r = rtoScore({ payment: "cod", totalPaise: 5000_00, phone: "1111", pincode: "", addressLine: "near temple" });
    expect(r.band).toBe("high");
    expect(r.reasons).toContain("Cash on delivery");
  });

  it("keeps a clean prepaid order low and caps prepaid below medium", () => {
    expect(rtoScore({ payment: "prepaid", totalPaise: 999_00, phone: "9876543210", pincode: "411045", addressLine: "Flat 12, Sunrise Towers, Baner Road" }).band).toBe("low");
    expect(rtoScore({ payment: "prepaid", totalPaise: 1, phone: "", pincode: "", addressLine: "" }).band).toBe("low");
  });

  it("lowers the score for a phone with a delivery history", () => {
    const base = { payment: "cod" as const, totalPaise: 999_00, phone: "9876543210", pincode: "411045", addressLine: "Flat 12, Sunrise Towers, Baner Road" };
    expect(rtoScore({ ...base, history: { delivered: 3, rto: 0 } }).score).toBeLessThan(rtoScore(base).score);
    expect(rtoScore({ ...base, history: { delivered: 0, rto: 2 } }).score).toBeGreaterThan(rtoScore(base).score);
  });
});

describe("courier choice", () => {
  const options = [
    { provider: "shiprocket", serviceName: "Cheap", amountRupees: 60, deliveryRate: 0.6 },
    { provider: "delhivery", serviceName: "Reliable", amountRupees: 70, deliveryRate: 0.9 },
    { provider: "shiprocket", serviceName: "Pricey", amountRupees: 120, deliveryRate: 0.99 },
  ];

  it("takes the cheapest for a low-risk order", () => {
    expect(pickCourier(options, "low")?.serviceName).toBe("Cheap");
  });

  it("pays up to 20% more for a better delivery rate on a risky order", () => {
    expect(pickCourier(options, "high")?.serviceName).toBe("Reliable");
  });

  it("returns null with no quotes", () => {
    expect(pickCourier([], "low")).toBeNull();
  });
});

describe("COD ageing and status", () => {
  it("buckets by days since delivery", () => {
    const now = new Date("2026-03-31T00:00:00Z");
    expect(codAgeBucket(new Date("2026-03-28T00:00:00Z"), now)).toBe("0-7");
    expect(codAgeBucket(new Date("2026-03-20T00:00:00Z"), now)).toBe("8-15");
    expect(codAgeBucket(new Date("2026-03-05T00:00:00Z"), now)).toBe("16-30");
    expect(codAgeBucket(new Date("2026-01-01T00:00:00Z"), now)).toBe("30+");
  });

  it("maps carrier statuses to order statuses", () => {
    expect(networkStatusFor("delivered")).toBe("delivered");
    expect(networkStatusFor("returned")).toBe("rto_in_transit");
    expect(networkStatusFor("out_for_delivery")).toBe("shipped");
    expect(networkStatusFor("unknown")).toBeNull();
  });
});

describe("Delhivery", () => {
  it("normalises scan statuses, treating RTO as a return", () => {
    expect(normalizeDelhiveryStatus("Delivered", "DL")).toBe("delivered");
    expect(normalizeDelhiveryStatus("RTO In Transit", "RT")).toBe("returned");
    expect(normalizeDelhiveryStatus("Manifested", "UD")).toBe("pre_transit");
    expect(normalizeDelhiveryStatus("Out for delivery")).toBe("out_for_delivery");
  });

  it("spots an NDR scan", () => {
    expect(isNdrScan({ StatusType: "UD", Instructions: "Consignee refused to accept" })).toBe(true);
    expect(isNdrScan({ StatusType: "UD", Instructions: "Shipment picked up" })).toBe(false);
  });

  it("builds a COD shipment in grams with a ten-digit phone", () => {
    const payload = buildDelhiveryShipment(
      {
        reference: "NO-000001-abc",
        orderNumber: "NO-000001",
        shipFrom: { name: "Supplier", street1: "MIDC", city: "Pune", state: "MH", postalCode: "411019", country: "IN", phone: "+91 98765 43210" },
        shipTo: { name: "Asha", street1: "Flat 12", city: "Mumbai", state: "MH", postalCode: "400001", country: "IN", phone: "+91-99999-88888" },
        parcels: [{ length: 20, width: 15, height: 10, dimensionUnit: "cm", weight: 0.75, weightUnit: "kg" }],
        cod: { amount: 1499, currency: "INR" },
        items: [{ name: "Kurta", quantity: 1, unitPrice: 1499 }],
      },
      "PUNE-WH",
    );
    const s = payload.shipments[0]!;
    expect(s.payment_mode).toBe("COD");
    expect(s.cod_amount).toBe("1499.00");
    expect(s.weight).toBe("750");
    expect(s.phone).toBe("9999988888");
    expect(payload.pickup_location.name).toBe("PUNE-WH");
    expect(delhiveryCreateBody(payload).startsWith("format=json&data=")).toBe(true);
  });
});
