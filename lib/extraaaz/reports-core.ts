/**
 * The arithmetic behind the network reports (phase 9). Inputs are orders the
 * viewer can already see; scoping happens before these run.
 */

export interface ReportShipment {
  supplierVendorId: string;
  status?: string | null;
  /** When the order was allocated to this shipment's warehouse; dispatch time runs from here to the AWB. */
  allocatedAt?: Date | string | null;
  shippedAt?: Date | string | null;
  deliveredAt?: Date | string | null;
}

export interface ReportOrder {
  status: string;
  payment: string;
  totalPaise: number;
  createdAt: Date | string;
  franchiseId?: string | null;
  distributorId?: string | null;
  sellerVendorId: string;
  exception?: string | null;
  lines: ReadonlyArray<{ supplierVendorId: string; quantity: number; supplierUnitCostPaise: number }>;
  shipments?: ReadonlyArray<ReportShipment>;
  /** The waterfall split, when the order was posted. */
  totals?: { platformPaise: number; franchisePaise: number; distributorPaise: number; sellerPaise: number; supplierPaise: number } | null;
}

const RETURNED = new Set(["rto_in_transit", "rto_delivered"]);
const rate = (part: number, whole: number) => (whole ? Math.round((part * 1000) / whole) / 1000 : 0);

export function dashboard(orders: readonly ReportOrder[]) {
  const byStatus: Record<string, number> = {};
  let gmvPaise = 0;
  let codOrders = 0;
  let exceptions = 0;
  let commissionPaise = 0;
  let sellerMarginPaise = 0;
  const sellers = new Set<string>();
  for (const o of orders) {
    byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
    if (o.status !== "cancelled") {
      gmvPaise += o.totalPaise;
      sellers.add(o.sellerVendorId);
    }
    if (o.payment === "cod") codOrders++;
    if (o.exception) exceptions++;
    if (o.totals && o.status !== "cancelled" && !RETURNED.has(o.status) && o.status !== "refunded") {
      commissionPaise += o.totals.platformPaise + o.totals.franchisePaise + o.totals.distributorPaise;
      sellerMarginPaise += o.totals.sellerPaise;
    }
  }
  const delivered = byStatus.delivered ?? 0;
  const returned = (byStatus.rto_in_transit ?? 0) + (byStatus.rto_delivered ?? 0);
  return {
    orders: orders.length,
    gmvPaise,
    averageOrderPaise: orders.length ? Math.round(gmvPaise / orders.length) : 0,
    codShare: rate(codOrders, orders.length),
    delivered,
    returned,
    rtoRate: rate(returned, delivered + returned),
    exceptions,
    commissionPaise,
    sellerMarginPaise,
    activeSellers: sellers.size,
    byStatus,
  };
}

const days = (from?: Date | string | null, to?: Date | string | null) =>
  from && to ? (new Date(to).getTime() - new Date(from).getTime()) / 86_400_000 : null;

/** Per supplier: what it sold, how fast it shipped, and how much came back. */
export function supplierPerformance(orders: readonly ReportOrder[]) {
  const rows = new Map<
    string,
    { supplierVendorId: string; orders: number; units: number; valuePaise: number; shipments: number; delivered: number; rto: number; cancelled: number; dispatchDays: number[] }
  >();
  const row = (id: string) => {
    let r = rows.get(id);
    if (!r) {
      r = { supplierVendorId: id, orders: 0, units: 0, valuePaise: 0, shipments: 0, delivered: 0, rto: 0, cancelled: 0, dispatchDays: [] };
      rows.set(id, r);
    }
    return r;
  };
  for (const o of orders) {
    if (o.status === "cancelled") {
      for (const id of new Set(o.lines.map((l) => l.supplierVendorId))) row(id).cancelled++;
      continue;
    }
    const seen = new Set<string>();
    for (const l of o.lines) {
      const r = row(l.supplierVendorId);
      if (!seen.has(l.supplierVendorId)) {
        r.orders++;
        seen.add(l.supplierVendorId);
      }
      r.units += l.quantity;
      r.valuePaise += l.quantity * l.supplierUnitCostPaise;
    }
    for (const s of o.shipments ?? []) {
      const r = row(s.supplierVendorId);
      if (!s.shippedAt) continue;
      r.shipments++;
      if (s.status === "delivered") r.delivered++;
      if (s.status === "rto" || s.status === "rto_delivered" || s.status === "rto_in_transit") r.rto++;
      const d = days(s.allocatedAt ?? o.createdAt, s.shippedAt);
      if (d !== null && d >= 0) r.dispatchDays.push(d);
    }
  }
  return [...rows.values()]
    .map(({ dispatchDays, ...r }) => ({
      ...r,
      averageDispatchDays: dispatchDays.length ? Math.round((dispatchDays.reduce((a, b) => a + b, 0) / dispatchDays.length) * 10) / 10 : null,
      rtoRate: rate(r.rto, r.delivered + r.rto),
    }))
    .sort((a, b) => b.valuePaise - a.valuePaise);
}

/** Per franchise or distributor: sales through it and the commission it earned. */
export function branchPerformance(orders: readonly ReportOrder[], field: "franchiseId" | "distributorId") {
  const rows = new Map<string, { organisationId: string; orders: number; gmvPaise: number; delivered: number; rto: number; sellers: Set<string>; commissionPaise: number }>();
  for (const o of orders) {
    const id = o[field];
    if (!id || o.status === "cancelled") continue;
    let r = rows.get(id);
    if (!r) {
      r = { organisationId: id, orders: 0, gmvPaise: 0, delivered: 0, rto: 0, sellers: new Set(), commissionPaise: 0 };
      rows.set(id, r);
    }
    r.orders++;
    r.gmvPaise += o.totalPaise;
    r.sellers.add(o.sellerVendorId);
    if (o.status === "delivered") r.delivered++;
    if (RETURNED.has(o.status)) r.rto++;
    else if (o.totals && o.status !== "refunded") r.commissionPaise += field === "franchiseId" ? o.totals.franchisePaise : o.totals.distributorPaise;
  }
  return [...rows.values()]
    .map(({ sellers, ...r }) => ({ ...r, sellers: sellers.size, rtoRate: rate(r.rto, r.delivered + r.rto) }))
    .sort((a, b) => b.gmvPaise - a.gmvPaise);
}
