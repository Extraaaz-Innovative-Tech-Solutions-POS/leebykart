import { RTO_RISK } from "@/lib/extraaaz/policy";

/**
 * The logistics decisions with no I/O: which warehouse ships a line, which
 * courier carries a parcel, how risky a COD order looks, and how old an
 * unremitted COD collection is.
 */

export function pincodeOf(text: string | null | undefined): string | null {
  const match = /\b([1-9]\d{5})\b/.exec(text ?? "");
  return match ? match[1]! : null;
}

/**
 * How far apart two Indian pincodes are, roughly. The digits are a hierarchy
 * (zone, sub-zone, sorting district, post office), so a longer shared prefix
 * is nearer; the numeric gap breaks ties within a prefix.
 */
export function pincodeDistance(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b) return 10_000;
  if (a === b) return 0;
  let shared = 0;
  while (shared < 6 && a[shared] === b[shared]) shared++;
  return (6 - shared) * 1000 + Math.min(999, Math.abs(Number(a) - Number(b)) % 1000);
}

export interface WarehouseStock {
  locationId: string;
  supplierVendorId: string;
  pincode: string | null;
  priority: number;
  /** Units on hand per stock key (`productId` or `productId:variantId`). */
  stock: Record<string, number>;
}

export interface AllocationLine {
  index: number;
  stockKey: string;
  supplierVendorId: string;
  quantity: number;
}

export interface Allocation {
  /** Line index to warehouse; null where no warehouse can fill the line. */
  assignments: Array<{ index: number; locationId: string | null }>;
  short: number[];
}

/**
 * Give each line to one of its supplier's warehouses that holds enough,
 * nearest first. A line stays whole (a parcel per line at worst), but an
 * order may split across warehouses. Lines are placed largest first so a big
 * line is not starved by a small one taking the only well-stocked warehouse.
 */
export function allocateLines(lines: readonly AllocationLine[], warehouses: readonly WarehouseStock[], destination: string | null): Allocation {
  const remaining = new Map(warehouses.map((w) => [w.locationId, { ...w.stock }]));
  const assignments: Allocation["assignments"] = [];
  const short: number[] = [];
  const ordered = [...lines].sort((a, b) => b.quantity - a.quantity);
  const chosen = new Set<string>();
  for (const line of ordered) {
    const candidates = warehouses
      .filter((w) => w.supplierVendorId === line.supplierVendorId && (remaining.get(w.locationId)![line.stockKey] ?? 0) >= line.quantity)
      .sort(
        (a, b) =>
          // A warehouse already shipping part of this order saves a parcel.
          Number(chosen.has(b.locationId)) - Number(chosen.has(a.locationId)) ||
          pincodeDistance(a.pincode, destination) - pincodeDistance(b.pincode, destination) ||
          a.priority - b.priority,
      );
    const pick = candidates[0];
    if (!pick) {
      short.push(line.index);
      assignments.push({ index: line.index, locationId: null });
      continue;
    }
    remaining.get(pick.locationId)![line.stockKey]! -= line.quantity;
    chosen.add(pick.locationId);
    assignments.push({ index: line.index, locationId: pick.locationId });
  }
  assignments.sort((a, b) => a.index - b.index);
  return { assignments, short: short.sort((a, b) => a - b) };
}

export interface RtoSignals {
  payment: "prepaid" | "cod";
  totalPaise: number;
  phone?: string | null;
  pincode?: string | null;
  addressLine?: string | null;
  /** Earlier orders to this phone: delivered and returned. */
  history?: { delivered: number; rto: number };
  /** RTO share at this pincode across the network, 0–1, when there are enough orders to say. */
  pincodeRtoRate?: number | null;
}

/**
 * A 0–100 RTO risk score with the reasons that built it. A heuristic, so the
 * reasons matter as much as the number: staff can see why and override it.
 */
export function rtoScore(signals: RtoSignals): { score: number; band: "low" | "medium" | "high"; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  const add = (points: number, reason: string) => {
    score += points;
    reasons.push(reason);
  };
  if (signals.payment === "cod") add(25, "Cash on delivery");
  if (signals.payment === "cod" && signals.totalPaise > 3000_00) add(10, "High COD value");
  const digits = (signals.phone ?? "").replace(/\D/g, "").slice(-10);
  if (!/^[6-9]\d{9}$/.test(digits)) add(15, "Phone is not a valid Indian mobile");
  else if (/^(\d)\1{9}$/.test(digits)) add(20, "Phone looks fake");
  if (!signals.pincode || !/^[1-9]\d{5}$/.test(signals.pincode)) add(15, "Pincode missing or invalid");
  if ((signals.addressLine ?? "").trim().length < 15) add(10, "Address is very short");
  const history = signals.history;
  if (history && history.rto > 0) add(Math.min(30, history.rto * 15), `${history.rto} earlier return${history.rto > 1 ? "s" : ""} to this phone`);
  if (history && history.delivered >= 2 && history.rto === 0) {
    score -= 15;
    reasons.push(`${history.delivered} earlier deliveries to this phone`);
  }
  if (signals.pincodeRtoRate != null && signals.pincodeRtoRate >= 0.3) add(15, "Pincode has a high return rate");
  if (signals.payment === "prepaid") score = Math.min(score, RTO_RISK.medium - 1);
  score = Math.max(0, Math.min(100, score));
  const band = score >= RTO_RISK.high ? "high" : score >= RTO_RISK.medium ? "medium" : "low";
  return { score, band, reasons };
}

export interface CourierOption {
  provider: string;
  serviceName: string;
  amountRupees: number;
  estimatedDays?: number;
  /** The courier's delivered share at the destination pincode, 0–1, if known. */
  deliveryRate?: number | null;
}

/**
 * Cheapest courier, unless the order is risky: then the one most likely to
 * deliver, accepting up to 20% more cost, because an RTO costs both legs.
 */
export function pickCourier(options: readonly CourierOption[], rtoBand: "low" | "medium" | "high"): CourierOption | null {
  if (options.length === 0) return null;
  const byCost = [...options].sort((a, b) => a.amountRupees - b.amountRupees || (a.estimatedDays ?? 99) - (b.estimatedDays ?? 99));
  if (rtoBand === "low") return byCost[0]!;
  const cheapest = byCost[0]!.amountRupees;
  const affordable = byCost.filter((o) => o.amountRupees <= cheapest * 1.2 + 0.0001);
  return [...affordable].sort((a, b) => (b.deliveryRate ?? 0.5) - (a.deliveryRate ?? 0.5) || a.amountRupees - b.amountRupees)[0]!;
}

/** Ageing buckets for COD collected but not yet remitted by the courier. */
export function codAgeBucket(deliveredAt: Date, now = new Date()): "0-7" | "8-15" | "16-30" | "30+" {
  const days = Math.floor((now.getTime() - deliveredAt.getTime()) / 86_400_000);
  if (days <= 7) return "0-7";
  if (days <= 15) return "8-15";
  if (days <= 30) return "16-30";
  return "30+";
}

/** Our status for a carrier's normalised tracking status. */
export function networkStatusFor(tracking: string): "shipped" | "delivered" | "rto_in_transit" | null {
  if (tracking === "delivered") return "delivered";
  if (tracking === "returned") return "rto_in_transit";
  if (tracking === "in_transit" || tracking === "out_for_delivery" || tracking === "pre_transit") return "shipped";
  return null;
}
