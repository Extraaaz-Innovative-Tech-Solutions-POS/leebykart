import { describe, expect, it } from "vitest";
import { branchPerformance, dashboard, supplierPerformance, type ReportOrder } from "@/lib/extraaaz/reports-core";
import { toCsv } from "@/lib/extraaaz/export";

const totals = { platformPaise: 1000, franchisePaise: 600, distributorPaise: 400, sellerPaise: 5000, supplierPaise: 30_000 };

const order = (over: Partial<ReportOrder>): ReportOrder => ({
  status: "delivered",
  payment: "prepaid",
  totalPaise: 50_000,
  createdAt: "2026-11-01T00:00:00Z",
  franchiseId: "f1",
  distributorId: "d1",
  sellerVendorId: "s1",
  lines: [{ supplierVendorId: "sup1", quantity: 2, supplierUnitCostPaise: 15_000 }],
  shipments: [{ supplierVendorId: "sup1", status: "delivered", shippedAt: "2026-11-03T00:00:00Z" }],
  totals,
  ...over,
});

const orders: ReportOrder[] = [
  order({}),
  order({ payment: "cod", sellerVendorId: "s2" }),
  order({ status: "rto_delivered", payment: "cod", shipments: [{ supplierVendorId: "sup1", status: "rto_delivered", shippedAt: "2026-11-02T00:00:00Z" }] }),
  order({ status: "cancelled", totalPaise: 99_000, shipments: [] }),
  order({ franchiseId: "f2", distributorId: null, exception: "Price under cost", totals: null, status: "received", shipments: [] }),
];

describe("dashboard", () => {
  const d = dashboard(orders);
  it("leaves cancelled orders out of GMV", () => {
    expect(d.orders).toBe(5);
    expect(d.gmvPaise).toBe(200_000);
  });
  it("counts returns against what reached a doorstep", () => {
    expect(d.delivered).toBe(2);
    expect(d.returned).toBe(1);
    expect(d.rtoRate).toBeCloseTo(0.333, 3);
  });
  it("counts commission only on orders that stayed sold", () => {
    expect(d.commissionPaise).toBe(2 * 2000);
    expect(d.sellerMarginPaise).toBe(2 * 5000);
    expect(d.exceptions).toBe(1);
    expect(d.codShare).toBe(0.4);
    expect(d.activeSellers).toBe(2);
  });
});

describe("supplierPerformance", () => {
  it("adds units at cost, dispatch speed and RTO per supplier", () => {
    const [row] = supplierPerformance(orders);
    expect(row!.supplierVendorId).toBe("sup1");
    expect(row!.orders).toBe(4);
    expect(row!.units).toBe(8);
    expect(row!.valuePaise).toBe(120_000);
    expect(row!.shipments).toBe(3);
    expect(row!.rto).toBe(1);
    expect(row!.cancelled).toBe(1);
    expect(row!.averageDispatchDays).toBeCloseTo(1.7, 1);
  });

  it("times dispatch from allocation, not from the order", () => {
    const [row] = supplierPerformance([
      order({ shipments: [{ supplierVendorId: "sup1", status: "shipped", allocatedAt: "2026-11-02T00:00:00Z", shippedAt: "2026-11-03T12:00:00Z" }] }),
    ]);
    expect(row!.averageDispatchDays).toBe(1.5);
  });
});

describe("branchPerformance", () => {
  it("groups by franchise with its own commission share", () => {
    const rows = branchPerformance(orders, "franchiseId");
    const f1 = rows.find((r) => r.organisationId === "f1")!;
    expect(f1.orders).toBe(3);
    expect(f1.sellers).toBe(2);
    expect(f1.commissionPaise).toBe(1200);
    expect(rows.find((r) => r.organisationId === "f2")!.commissionPaise).toBe(0);
  });
  it("skips orders without the branch level", () => {
    expect(branchPerformance(orders, "distributorId").map((r) => r.organisationId)).toEqual(["d1"]);
  });
});

describe("CSV export", () => {
  it("neutralises formula cells and quotes commas", () => {
    expect(toCsv({ name: "x", columns: ["a", "b"], rows: [["=SUM(A1)", "x,y"]] })).toBe('a,b\r\n\'=SUM(A1),"x,y"\r\n');
  });
});
