import "server-only";

import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { NetworkLedgerEntry, type NetworkLedgerEntryRecord } from "@/models/network/ledger-entry.model";
import { SETTLEMENT, RTO_CHARGE_TO_SELLER } from "@/lib/extraaaz/policy";
import {
  codRemittancePostings,
  reversalPostings,
  rtoChargePostings,
  salePostings,
  splitOrder,
  type NetworkPostingDraft,
  type WaterfallLineInput,
  type WaterfallOrder,
} from "@/lib/finance/waterfall";
import { postDrafts, setAvailability } from "@/lib/extraaaz/ledger";

/**
 * When a network order touches the ledger:
 * - prepaid: on receipt (the gateway holds the money); COD: when it ships.
 *   Every credit is held (`availableAt` null) until delivery.
 * - delivered: the hold lifts after the settlement cycle or the RTO window,
 *   whichever is longer (CM-9).
 * - refund, return, RTO: every share is reversed (CM-6); an RTO also charges
 *   the seller the shipping.
 * - COD remittance clears `cod_receivable` (FR-29).
 */

type RatesInput = { platformBp?: number | null; franchiseBp?: number | null; distributorBp?: number | null } | null;
type SplitInput = {
  lines: ReadonlyArray<{
    quantity: number;
    unitPricePaise: number;
    supplierUnitCostPaise: number;
    gstRateBp: number;
    rates?: RatesInput;
  }>;
  rates?: RatesInput;
  franchiseId?: unknown;
  distributorId?: unknown;
  shippingPaise?: number | null;
};

export function orderLines(order: SplitInput): WaterfallLineInput[] {
  const rates = {
    platformBp: order.rates?.platformBp ?? 0,
    franchiseBp: order.rates?.franchiseBp ?? 0,
    distributorBp: order.rates?.distributorBp ?? 0,
  };
  return order.lines.map((l) => ({
    quantity: l.quantity,
    unitPricePaise: l.unitPricePaise,
    supplierUnitCostPaise: l.supplierUnitCostPaise,
    gstRateBp: l.gstRateBp,
    rates:
      l.rates?.platformBp != null
        ? { platformBp: l.rates.platformBp, franchiseBp: l.rates.franchiseBp ?? 0, distributorBp: l.rates.distributorBp ?? 0 }
        : rates,
    hasFranchise: Boolean(order.franchiseId),
    hasDistributor: Boolean(order.distributorId),
  }));
}

export function orderSplit(order: SplitInput): WaterfallOrder {
  return splitOrder(orderLines(order), order.shippingPaise ?? 0);
}

function saleDrafts(order: NetworkOrderRecord): NetworkPostingDraft[] {
  const split = orderSplit(order);
  const bySupplier = new Map<string, number>();
  split.lines.forEach((line, i) => {
    const id = order.lines[i]!.supplierVendorId;
    bySupplier.set(id, (bySupplier.get(id) ?? 0) + line.supplierPaise);
  });
  return salePostings(
    `norder:${order._id}`,
    split,
    {
      supplier: [...bySupplier].map(([id, paise]) => ({ id, paise })),
      franchiseId: order.franchiseId ?? null,
      distributorId: order.distributorId ?? null,
      sellerId: order.sellerVendorId,
    },
    order.payment as "prepaid" | "cod",
  );
}

function context(order: NetworkOrderRecord) {
  return {
    orgPath: (order.orgPath ?? []).map(String),
    sellerVendorId: order.sellerVendorId,
    supplierVendorIds: (order.supplierVendorIds ?? []).map(String),
    networkOrderId: order._id,
    commissionPlanId: order.commissionPlanId ?? null,
  };
}

/** Post the sale once. Safe to call on every status change. */
export async function postSale(order: NetworkOrderRecord): Promise<void> {
  if (order.postedAt) return;
  await postDrafts(saleDrafts(order), { ...context(order), availableAt: null });
  await NetworkOrder.updateOne({ _id: order._id, postedAt: { $exists: false } }, { $set: { postedAt: new Date() } });
}

export async function releaseOnDelivery(order: NetworkOrderRecord, deliveredAt = new Date()) {
  if (!order.postedAt) await postSale(order);
  const days = Math.max(SETTLEMENT.cycleDays, SETTLEMENT.rtoWindowDays);
  await setAvailability(order._id, new Date(deliveredAt.getTime() + days * 86_400_000));
}

/** Reverse every share. `fraction` in parts per 10 000 for a partial return. */
export async function reverseOrder(
  order: NetworkOrderRecord,
  reason: "refund" | "return" | "rto",
  reversalKey: string,
  options: { fraction?: number; rtoChargePaise?: number } = {},
) {
  if (!order.postedAt) {
    // Nothing was posted (an RTO before a COD shipment posted): only the charge applies.
    if (reason === "rto" && RTO_CHARGE_TO_SELLER && options.rtoChargePaise) {
      await postDrafts(rtoChargePostings(`norder:${order._id}`, order.sellerVendorId, options.rtoChargePaise), context(order));
    }
    return;
  }
  const posted = await NetworkLedgerEntry.find({ networkOrderId: order._id, event: "sale" }).lean<NetworkLedgerEntryRecord[]>();
  const drafts: NetworkPostingDraft[] = posted.map((p) => ({
    key: p.key,
    debit: p.debit as NetworkPostingDraft["debit"],
    credit: p.credit as NetworkPostingDraft["credit"],
    amountPaise: p.amountPaise,
    party: { kind: p.party!.kind as NetworkPostingDraft["party"]["kind"], id: p.party!.id ?? null },
    event: "sale",
    note: p.note ?? "",
  }));
  const reversal = reversalPostings(drafts, reason, reversalKey, options.fraction ?? 10_000);
  if (reason === "rto" && RTO_CHARGE_TO_SELLER && options.rtoChargePaise) {
    reversal.push(...rtoChargePostings(`norder:${order._id}`, order.sellerVendorId, options.rtoChargePaise));
  }
  await postDrafts(reversal, context(order));
  if ((options.fraction ?? 10_000) === 10_000) {
    await NetworkOrder.updateOne({ _id: order._id }, { $set: { reversedAt: new Date() } });
  }
}

export async function recordCodRemittance(order: NetworkOrderRecord, amountPaise: number, reference: string) {
  await postDrafts(codRemittancePostings(`norder:${order._id}`, amountPaise, reference), context(order));
}
