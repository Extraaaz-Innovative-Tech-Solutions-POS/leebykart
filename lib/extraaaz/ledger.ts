import "server-only";

import { Types } from "mongoose";
import { AuthorizationError } from "@/lib/api/errors";
import { NetworkLedgerEntry, type NetworkLedgerEntryRecord } from "@/models/network/ledger-entry.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { Vendor } from "@/models/vendor.model";
import { PARTY_PAYABLE, type NetworkPostingDraft, type PartyRef } from "@/lib/finance/waterfall";
import type { NetworkViewer } from "@/lib/extraaaz/access";

/**
 * Writing and reading the network sub-ledger. The pure rules live in
 * lib/finance/waterfall.ts; this file only stores them. AI modules never
 * import it.
 */

export interface PostingContext {
  orgPath?: string[];
  sellerVendorId?: string;
  supplierVendorIds?: string[];
  networkOrderId?: Types.ObjectId | string;
  withdrawalId?: Types.ObjectId | string;
  commissionPlanId?: Types.ObjectId | string | null;
  availableAt?: Date | null;
  date?: Date;
}

/** Store postings; a key already written is skipped, so a replay posts nothing. Returns how many were new. */
export async function postDrafts(drafts: readonly NetworkPostingDraft[], context: PostingContext = {}): Promise<number> {
  if (drafts.length === 0) return 0;
  const docs = drafts.map((d) => ({
    key: d.key,
    date: context.date ?? new Date(),
    debit: d.debit,
    credit: d.credit,
    amountPaise: d.amountPaise,
    party: d.party,
    counterparty: d.counterparty,
    event: d.event,
    note: d.note,
    orgPath: context.orgPath ?? [],
    sellerVendorId: context.sellerVendorId,
    supplierVendorIds: context.supplierVendorIds ?? [],
    networkOrderId: context.networkOrderId,
    withdrawalId: context.withdrawalId,
    commissionPlanId: context.commissionPlanId ?? undefined,
    availableAt: context.availableAt ?? null,
  }));
  try {
    const result = await NetworkLedgerEntry.insertMany(docs, { ordered: false });
    return result.length;
  } catch (error) {
    const e = error as { code?: number; writeErrors?: Array<{ code?: number; err?: { code?: number } }>; insertedDocs?: unknown[] };
    const errors = e.writeErrors ?? [];
    const onlyDuplicates = e.code === 11000 || (errors.length > 0 && errors.every((w) => (w.code ?? w.err?.code) === 11000));
    if (onlyDuplicates) return e.insertedDocs?.length ?? 0;
    throw error;
  }
}

/** Release every hold on an order's credits at `availableAt` (delivery + settlement cycle). */
export async function setAvailability(networkOrderId: Types.ObjectId | string, availableAt: Date | null) {
  await NetworkLedgerEntry.updateMany({ networkOrderId, event: "sale" }, { $set: { availableAt } });
}

function partyQuery(party: PartyRef) {
  return {
    $or: [
      { "party.kind": party.kind, "party.id": party.id },
      { "counterparty.kind": party.kind, "counterparty.id": party.id },
    ],
  };
}

export interface WalletSummary {
  party: PartyRef;
  balancePaise: number;
  heldPaise: number;
  availablePaise: number;
  pendingWithdrawalPaise: number;
}

/** Balance, held and available for one wallet. Held credits wait for delivery plus the cycle (CM-9). */
export async function walletSummary(party: PartyRef, now = new Date()): Promise<WalletSummary> {
  const payable = PARTY_PAYABLE[party.kind];
  const entries = await NetworkLedgerEntry.find(partyQuery(party))
    .select("debit credit amountPaise party counterparty availableAt event")
    .lean<NetworkLedgerEntryRecord[]>();
  let balance = 0;
  let held = 0;
  let pending = 0;
  const mine = (ref?: { kind?: string | null; id?: string | null } | null) => ref?.kind === party.kind && (ref?.id ?? null) === party.id;
  for (const e of entries) {
    if (!mine(e.party) && !mine(e.counterparty)) continue;
    if (e.credit === payable) {
      balance += e.amountPaise;
      if (e.event === "sale" && (!e.availableAt || e.availableAt > now)) held += e.amountPaise;
    }
    if (e.debit === payable) balance -= e.amountPaise;
    if (e.event === "withdrawal_hold") pending += e.amountPaise;
    if (e.event === "withdrawal_paid" || e.event === "withdrawal_released") pending -= e.amountPaise;
  }
  // A reversed sale lowers the balance through its own debit; never report more held than is there.
  held = Math.max(0, Math.min(held, balance));
  return { party, balancePaise: balance, heldPaise: held, availablePaise: Math.max(0, balance - held), pendingWithdrawalPaise: pending };
}

export interface StatementRow {
  date: Date;
  key: string;
  event: string;
  note: string;
  creditPaise: number;
  debitPaise: number;
  runningPaise: number;
  availableAt: Date | null;
  networkOrderId: string | null;
}

export async function walletStatement(party: PartyRef, range: { from?: Date; to?: Date } = {}): Promise<StatementRow[]> {
  const payable = PARTY_PAYABLE[party.kind];
  const query: Record<string, unknown> = partyQuery(party);
  if (range.from || range.to) query.date = { ...(range.from ? { $gte: range.from } : {}), ...(range.to ? { $lte: range.to } : {}) };
  const entries = await NetworkLedgerEntry.find(query).sort({ date: 1, _id: 1 }).limit(5000).lean<NetworkLedgerEntryRecord[]>();
  let running = 0;
  return entries
    .filter((e) => e.credit === payable || e.debit === payable)
    .map((e) => {
      const credit = e.credit === payable ? e.amountPaise : 0;
      const debit = e.debit === payable ? e.amountPaise : 0;
      running += credit - debit;
      return {
        date: e.date,
        key: e.key,
        event: e.event,
        note: e.note ?? "",
        creditPaise: credit,
        debitPaise: debit,
        runningPaise: running,
        availableAt: e.availableAt ?? null,
        networkOrderId: e.networkOrderId ? String(e.networkOrderId) : null,
      };
    });
}

/** The wallet the viewer holds themselves, if any. */
export function ownWallet(viewer: NetworkViewer): PartyRef | null {
  if (viewer.scope.level === "organisation") return { kind: viewer.scope.kind, id: viewer.scope.organisationId };
  if (viewer.scope.level === "vendor") return { kind: viewer.scope.vendorKind, id: viewer.scope.vendorId };
  return null;
}

/** Refuse a wallet the viewer may not read: someone else's branch, or a sibling. */
export async function assertCanReadParty(viewer: NetworkViewer, party: PartyRef): Promise<void> {
  if (viewer.scope.level === "platform") return;
  if (viewer.scope.level === "vendor") {
    if (party.id === viewer.scope.vendorId) return;
    throw new AuthorizationError("You can only see your own wallet");
  }
  const mine = viewer.scope.organisationId;
  if (party.kind === "franchise" || party.kind === "distributor") {
    if (party.id === mine) return;
    const org = await NetworkOrganisation.findById(party.id).select("path").lean<OrganisationRecord>();
    if (org && org.path.some((p) => String(p) === mine)) return;
  } else if (party.kind === "seller" && party.id) {
    const vendor = await Vendor.findById(party.id).select("network").lean<{ network?: { organisationId?: Types.ObjectId } }>();
    const orgId = vendor?.network?.organisationId ? String(vendor.network.organisationId) : null;
    if (orgId === mine) return;
    if (orgId) {
      const org = await NetworkOrganisation.findById(orgId).select("path").lean<OrganisationRecord>();
      if (org && org.path.some((p) => String(p) === mine)) return;
    }
  }
  throw new AuthorizationError("That wallet is outside your organisation");
}

export function parseParty(value: string | undefined | null): PartyRef | null {
  if (!value) return null;
  const [kind, id] = value.split(":");
  if (!kind || !["supplier", "franchise", "distributor", "seller"].includes(kind) || !id || !Types.ObjectId.isValid(id)) return null;
  return { kind: kind as PartyRef["kind"], id };
}
