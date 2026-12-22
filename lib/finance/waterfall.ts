import { LEDGER_ACCOUNT, type LedgerAccount } from "@/lib/finance/accounts";

/**
 * The Extraaaz money waterfall, in integer paise, without a database.
 *
 * One order line is split five ways: the supplier's cost, the franchise's and
 * the distributor's commission, the seller's margin, and what is left for the
 * platform. GST is carved out first and kept on `tax_payable`, the way duty is
 * kept out of commission in postings.ts, so nobody earns a share of the tax.
 * Shipping charged to the buyer is the platform's.
 *
 * The invariant every caller relies on, and the fixture tests check:
 *   supplier + franchise + distributor + seller + platform + tax + shipping
 *   = what the buyer paid, to the paisa.
 * Rounding never creates or loses a paisa: every share is floored and the
 * platform takes the remainder.
 *
 * Nothing here imports the AI modules, and nothing in lib/ai* may import this.
 */

export type WaterfallParty = "supplier" | "franchise" | "distributor" | "seller" | "platform";

export interface WaterfallRates {
  platformBp: number;
  franchiseBp: number;
  distributorBp: number;
}

export interface WaterfallLineInput {
  quantity: number;
  /** The seller's selling price per unit, GST inclusive. */
  unitPricePaise: number;
  /** The supplier's price per unit, GST exclusive (the taxable base). */
  supplierUnitCostPaise: number;
  /** GST rate of the product, basis points (1800 = 18%). */
  gstRateBp: number;
  rates: WaterfallRates;
  /** False when the line has no franchise above it (a platform-direct seller). */
  hasFranchise?: boolean;
  hasDistributor?: boolean;
}

export interface WaterfallLine {
  grossPaise: number;
  taxablePaise: number;
  taxPaise: number;
  supplierPaise: number;
  franchisePaise: number;
  distributorPaise: number;
  sellerPaise: number;
  platformPaise: number;
}

export class WaterfallError extends Error {}

function assertPaise(name: string, value: number) {
  if (!Number.isInteger(value) || value < 0) throw new WaterfallError(`${name} must be a whole number of paise ≥ 0`);
}

const bp = (amount: number, rateBp: number) => Math.floor((amount * rateBp) / 10_000);

/** The taxable value inside a GST-inclusive amount; the tax is the rest. */
export function splitInclusiveGst(grossPaise: number, gstRateBp: number): { taxablePaise: number; taxPaise: number } {
  assertPaise("gross", grossPaise);
  const taxablePaise = Math.round((grossPaise * 10_000) / (10_000 + gstRateBp));
  return { taxablePaise, taxPaise: grossPaise - taxablePaise };
}

export function splitLine(input: WaterfallLineInput): WaterfallLine {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new WaterfallError("quantity must be a positive whole number");
  assertPaise("unit price", input.unitPricePaise);
  assertPaise("supplier cost", input.supplierUnitCostPaise);
  const grossPaise = input.unitPricePaise * input.quantity;
  const { taxablePaise, taxPaise } = splitInclusiveGst(grossPaise, input.gstRateBp);
  const supplierPaise = input.supplierUnitCostPaise * input.quantity;
  const franchisePaise = input.hasFranchise === false ? 0 : bp(taxablePaise, input.rates.franchiseBp);
  const distributorPaise = input.hasDistributor === false ? 0 : bp(taxablePaise, input.rates.distributorBp);
  const platformFee = bp(taxablePaise, input.rates.platformBp);
  const sellerPaise = taxablePaise - supplierPaise - franchisePaise - distributorPaise - platformFee;
  if (sellerPaise < 0) {
    throw new WaterfallError(
      `The selling price does not cover the supplier cost and commissions (short by ${-sellerPaise} paise)`,
    );
  }
  const platformPaise = taxablePaise - supplierPaise - franchisePaise - distributorPaise - sellerPaise;
  return { grossPaise, taxablePaise, taxPaise, supplierPaise, franchisePaise, distributorPaise, sellerPaise, platformPaise };
}

export interface WaterfallOrder {
  lines: WaterfallLine[];
  shippingPaise: number;
  totals: Omit<WaterfallLine, "grossPaise" | "taxablePaise"> & { shippingPaise: number; totalPaise: number; taxablePaise: number };
}

export function splitOrder(lines: WaterfallLineInput[], shippingPaise = 0): WaterfallOrder {
  assertPaise("shipping", shippingPaise);
  const split = lines.map(splitLine);
  const sum = (key: keyof WaterfallLine) => split.reduce((s, l) => s + l[key], 0);
  const totals = {
    taxablePaise: sum("taxablePaise"),
    taxPaise: sum("taxPaise"),
    supplierPaise: sum("supplierPaise"),
    franchisePaise: sum("franchisePaise"),
    distributorPaise: sum("distributorPaise"),
    sellerPaise: sum("sellerPaise"),
    platformPaise: sum("platformPaise"),
    shippingPaise,
    totalPaise: sum("grossPaise") + shippingPaise,
  };
  const parts =
    totals.supplierPaise +
    totals.franchisePaise +
    totals.distributorPaise +
    totals.sellerPaise +
    totals.platformPaise +
    totals.taxPaise +
    totals.shippingPaise;
  if (parts !== totals.totalPaise) throw new WaterfallError(`Waterfall does not balance: ${parts} ≠ ${totals.totalPaise}`);
  return { lines: split, shippingPaise, totals };
}

// --- Postings -------------------------------------------------------------

export interface PartyRef {
  kind: WaterfallParty;
  /** Vendor id for supplier and seller, organisation id for franchise and distributor; null for the platform. */
  id: string | null;
}

export interface NetworkPostingDraft {
  key: string;
  debit: LedgerAccount;
  credit: LedgerAccount;
  amountPaise: number;
  /** Whose wallet the payable side belongs to. */
  party: PartyRef;
  /** The other wallet, when money moves between two parties (a rejected-sample charge). */
  counterparty?: PartyRef;
  event: NetworkPostingEvent;
  note: string;
}

export type NetworkPostingEvent =
  | "sale"
  | "cod_remittance"
  | "reversal"
  | "rto_charge"
  | "withdrawal_hold"
  | "withdrawal_paid"
  | "withdrawal_released"
  | "licence_fee"
  | "top_up"
  | "sample_charge"
  | "advance";

export const PARTY_PAYABLE: Record<WaterfallParty, LedgerAccount> = {
  supplier: LEDGER_ACCOUNT.SUPPLIER_PAYABLE,
  franchise: LEDGER_ACCOUNT.FRANCHISE_PAYABLE,
  distributor: LEDGER_ACCOUNT.DISTRIBUTOR_PAYABLE,
  seller: LEDGER_ACCOUNT.SELLER_PAYABLE,
  platform: LEDGER_ACCOUNT.COMMISSION_INCOME,
};

export interface SaleParties {
  supplier: Array<{ id: string; paise: number }>;
  franchiseId: string | null;
  distributorId: string | null;
  sellerId: string;
}

/**
 * The postings for a delivered (prepaid) or shipped-COD order. Prepaid money
 * is with the gateway; COD money is with the courier until it remits.
 */
export function salePostings(
  orderKey: string,
  order: WaterfallOrder,
  parties: SaleParties,
  payment: "prepaid" | "cod",
): NetworkPostingDraft[] {
  const cash = payment === "cod" ? LEDGER_ACCOUNT.COD_RECEIVABLE : LEDGER_ACCOUNT.CASH_GATEWAY;
  const t = order.totals;
  const supplierTotal = parties.supplier.reduce((s, p) => s + p.paise, 0);
  if (supplierTotal !== t.supplierPaise) throw new WaterfallError("Supplier shares do not add up to the supplier total");
  const drafts: NetworkPostingDraft[] = [];
  const add = (suffix: string, credit: LedgerAccount, amountPaise: number, party: PartyRef, note: string) => {
    if (amountPaise > 0) drafts.push({ key: `${orderKey}:sale:${suffix}`, debit: cash, credit, amountPaise, party, event: "sale", note });
  };
  for (const s of parties.supplier) add(`supplier:${s.id}`, LEDGER_ACCOUNT.SUPPLIER_PAYABLE, s.paise, { kind: "supplier", id: s.id }, "Supplier cost");
  add("franchise", LEDGER_ACCOUNT.FRANCHISE_PAYABLE, t.franchisePaise, { kind: "franchise", id: parties.franchiseId }, "Franchise commission");
  add("distributor", LEDGER_ACCOUNT.DISTRIBUTOR_PAYABLE, t.distributorPaise, { kind: "distributor", id: parties.distributorId }, "Distributor commission");
  add("seller", LEDGER_ACCOUNT.SELLER_PAYABLE, t.sellerPaise, { kind: "seller", id: parties.sellerId }, "Seller margin");
  add("platform", LEDGER_ACCOUNT.COMMISSION_INCOME, t.platformPaise, { kind: "platform", id: null }, "Platform commission");
  add("tax", LEDGER_ACCOUNT.TAX_PAYABLE, t.taxPaise, { kind: "platform", id: null }, "GST collected");
  add("shipping", LEDGER_ACCOUNT.SHIPPING_INCOME, t.shippingPaise, { kind: "platform", id: null }, "Shipping charged");
  return drafts;
}

/** The courier remitted the COD it collected (FR-29). */
export function codRemittancePostings(orderKey: string, amountPaise: number, remittanceRef: string): NetworkPostingDraft[] {
  assertPaise("remittance", amountPaise);
  return [
    {
      key: `${orderKey}:cod_remittance:${remittanceRef}`,
      debit: LEDGER_ACCOUNT.CASH_BANK,
      credit: LEDGER_ACCOUNT.COD_RECEIVABLE,
      amountPaise,
      party: { kind: "platform", id: null },
      event: "cod_remittance",
      note: `COD remitted (${remittanceRef})`,
    },
  ];
}

/**
 * Undo every share of a sale (CM-6): refund, return, or RTO. `fraction` is
 * the part of the order undone, as parts-per-10 000 (10 000 = all of it); a
 * partial reversal floors each share and gives the platform the remainder, so
 * the reversal balances exactly like the sale did.
 */
export function reversalPostings(
  sale: readonly NetworkPostingDraft[],
  reason: "refund" | "return" | "rto",
  reversalKey: string,
  fraction = 10_000,
): NetworkPostingDraft[] {
  if (!Number.isInteger(fraction) || fraction <= 0 || fraction > 10_000) throw new WaterfallError("fraction is 1 to 10 000");
  const shares = sale.filter((p) => p.event === "sale");
  const total = shares.reduce((s, p) => s + p.amountPaise, 0);
  const target = Math.floor((total * fraction) / 10_000);
  const amounts = shares.map((p) => (fraction === 10_000 ? p.amountPaise : Math.floor((p.amountPaise * fraction) / 10_000)));
  const gap = target - amounts.reduce((s, a) => s + a, 0);
  const platformIndex = shares.findIndex((p) => p.credit === LEDGER_ACCOUNT.COMMISSION_INCOME);
  if (gap !== 0) amounts[platformIndex >= 0 ? platformIndex : 0]! += gap;
  return shares
    .map((p, i) => ({
      key: `${p.key}:reverse:${reversalKey}`,
      debit: p.credit,
      credit: p.debit,
      amountPaise: amounts[i]!,
      party: p.party,
      event: "reversal" as const,
      note: `${reason.toUpperCase()}: ${p.note}`,
    }))
    .filter((p) => p.amountPaise > 0);
}

/** Forward and return shipping on an RTO, charged to the seller's wallet (CM-6). */
export function rtoChargePostings(orderKey: string, sellerId: string, amountPaise: number): NetworkPostingDraft[] {
  assertPaise("RTO charge", amountPaise);
  if (amountPaise === 0) return [];
  return [
    {
      key: `${orderKey}:rto_charge`,
      debit: LEDGER_ACCOUNT.SELLER_PAYABLE,
      credit: LEDGER_ACCOUNT.SHIPPING_INCOME,
      amountPaise,
      party: { kind: "seller", id: sellerId },
      event: "rto_charge",
      note: "RTO shipping charged to the seller",
    },
  ];
}

/** A withdrawal: held when requested, paid out or released when decided. */
export function withdrawalPostings(
  withdrawalId: string,
  party: PartyRef,
  amountPaise: number,
  step: "hold" | "paid" | "released",
): NetworkPostingDraft[] {
  assertPaise("withdrawal", amountPaise);
  const payable = PARTY_PAYABLE[party.kind];
  const map = {
    hold: { debit: payable, credit: LEDGER_ACCOUNT.WALLET_HOLD, event: "withdrawal_hold" as const, note: "Withdrawal requested" },
    paid: { debit: LEDGER_ACCOUNT.WALLET_HOLD, credit: LEDGER_ACCOUNT.CASH_BANK, event: "withdrawal_paid" as const, note: "Withdrawal paid" },
    released: { debit: LEDGER_ACCOUNT.WALLET_HOLD, credit: payable, event: "withdrawal_released" as const, note: "Withdrawal rejected; balance released" },
  }[step];
  return [{ key: `withdrawal:${withdrawalId}:${step}`, amountPaise, party, ...map }];
}

/** The licence fee charged to an organisation's wallet (CM-4). */
export function licenceFeePostings(key: string, party: PartyRef, amountPaise: number, note: string): NetworkPostingDraft[] {
  assertPaise("licence fee", amountPaise);
  return [
    { key, debit: PARTY_PAYABLE[party.kind], credit: LEDGER_ACCOUNT.SUBSCRIPTION_INCOME, amountPaise, party, event: "licence_fee", note },
  ];
}

/** A rejected sample (FR-35): the requester's wallet pays the supplier's. */
export function sampleChargePostings(key: string, payer: PartyRef, supplierId: string, amountPaise: number): NetworkPostingDraft[] {
  assertPaise("sample charge", amountPaise);
  if (amountPaise === 0) return [];
  return [
    {
      key,
      debit: PARTY_PAYABLE[payer.kind],
      credit: LEDGER_ACCOUNT.SUPPLIER_PAYABLE,
      amountPaise,
      party: payer,
      counterparty: { kind: "supplier", id: supplierId },
      event: "sample_charge",
      note: "Rejected sample charge",
    },
  ];
}

/** Money paid in to a wallet (FR-31 top-up, FR-36 advance). */
export function walletTopUpPostings(key: string, party: PartyRef, amountPaise: number, event: "top_up" | "advance" = "top_up"): NetworkPostingDraft[] {
  assertPaise("top-up", amountPaise);
  return [
    {
      key,
      debit: LEDGER_ACCOUNT.CASH_GATEWAY,
      credit: PARTY_PAYABLE[party.kind],
      amountPaise,
      party,
      event,
      note: event === "top_up" ? "Wallet top-up" : "Purchase order advance",
    },
  ];
}

/** Net balance per account across postings: debits positive, credits negative. */
export function trialBalance(postings: readonly Pick<NetworkPostingDraft, "debit" | "credit" | "amountPaise">[]) {
  const balance = new Map<LedgerAccount, number>();
  for (const p of postings) {
    balance.set(p.debit, (balance.get(p.debit) ?? 0) + p.amountPaise);
    balance.set(p.credit, (balance.get(p.credit) ?? 0) - p.amountPaise);
  }
  return balance;
}

/** What a party's wallet holds: credits to its payable less debits from it. */
export function walletBalance(
  postings: readonly Pick<NetworkPostingDraft, "debit" | "credit" | "amountPaise" | "party" | "counterparty">[],
  party: PartyRef,
): number {
  const payable = PARTY_PAYABLE[party.kind];
  const same = (ref?: PartyRef) => Boolean(ref && ref.kind === party.kind && ref.id === party.id);
  let total = 0;
  for (const p of postings) {
    if (!same(p.party) && !same(p.counterparty)) continue;
    if (p.credit === payable) total += p.amountPaise;
    if (p.debit === payable) total -= p.amountPaise;
  }
  return total;
}
