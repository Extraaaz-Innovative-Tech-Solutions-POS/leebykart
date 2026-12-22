import "server-only";

import { Types } from "mongoose";
import { AuthorizationError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { NetworkLedgerEntry } from "@/models/network/ledger-entry.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { Vendor } from "@/models/vendor.model";
import { LICENCE_FEE_PAISE } from "@/lib/extraaaz/policy";
import { PARTY_PAYABLE, licenceFeePostings, walletTopUpPostings, type PartyRef } from "@/lib/finance/waterfall";
import { postDrafts } from "@/lib/extraaaz/ledger";
import { networkAudit } from "@/lib/extraaaz/audit";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { vendorOrgPath } from "@/lib/extraaaz/organisations";

export interface WalletRow {
  party: PartyRef;
  name: string;
  balancePaise: number;
  heldPaise: number;
}

/** Every wallet the viewer may see, with balance and held amount. */
export async function listWallets(viewer: NetworkViewer): Promise<WalletRow[]> {
  const match: Record<string, unknown> = {};
  if (viewer.scope.level === "organisation") match.orgPath = viewer.scope.organisationId;
  if (viewer.scope.level === "vendor") {
    match.$or = [{ "party.id": viewer.scope.vendorId }, { "counterparty.id": viewer.scope.vendorId }];
  }
  const now = new Date();
  const rows = await NetworkLedgerEntry.aggregate<{
    _id: { side: string; kind: string; id: string | null; debit: string; credit: string; held: boolean };
    amount: number;
  }>([
    { $match: match },
    {
      $project: {
        amountPaise: 1,
        debit: 1,
        credit: 1,
        held: { $and: [{ $eq: ["$event", "sale"] }, { $or: [{ $eq: ["$availableAt", null] }, { $gt: ["$availableAt", now] }] }] },
        sides: {
          $concatArrays: [
            [{ side: "party", kind: "$party.kind", id: "$party.id" }],
            { $cond: [{ $ifNull: ["$counterparty.kind", false] }, [{ side: "counterparty", kind: "$counterparty.kind", id: "$counterparty.id" }], []] },
          ],
        },
      },
    },
    { $unwind: "$sides" },
    {
      $group: {
        _id: { side: "$sides.side", kind: "$sides.kind", id: "$sides.id", debit: "$debit", credit: "$credit", held: "$held" },
        amount: { $sum: "$amountPaise" },
      },
    },
  ]);
  const wallets = new Map<string, WalletRow>();
  for (const r of rows) {
    const kind = r._id.kind as PartyRef["kind"];
    if (kind === "platform") continue;
    const payable = PARTY_PAYABLE[kind];
    const key = `${kind}:${r._id.id}`;
    const w = wallets.get(key) ?? { party: { kind, id: r._id.id }, name: "", balancePaise: 0, heldPaise: 0 };
    if (r._id.credit === payable) {
      w.balancePaise += r.amount;
      if (r._id.held) w.heldPaise += r.amount;
    }
    if (r._id.debit === payable) w.balancePaise -= r.amount;
    wallets.set(key, w);
  }
  const list = [...wallets.values()];
  const orgIds = list.filter((w) => w.party.kind === "franchise" || w.party.kind === "distributor").map((w) => w.party.id!);
  const vendorIds = list.filter((w) => w.party.kind === "seller" || w.party.kind === "supplier").map((w) => w.party.id!);
  const [orgs, vendors] = await Promise.all([
    NetworkOrganisation.find({ _id: { $in: orgIds.filter((id) => Types.ObjectId.isValid(id)) } }).select("name").lean<{ _id: unknown; name: string }[]>(),
    Vendor.find({ _id: { $in: vendorIds.filter((id) => Types.ObjectId.isValid(id)) } }).select("storeName").lean<{ _id: unknown; storeName: string }[]>(),
  ]);
  const names = new Map<string, string>([
    ...orgs.map((o) => [String(o._id), o.name] as [string, string]),
    ...vendors.map((v) => [String(v._id), v.storeName] as [string, string]),
  ]);
  for (const w of list) {
    w.name = names.get(String(w.party.id)) ?? String(w.party.id);
    w.heldPaise = Math.max(0, Math.min(w.heldPaise, w.balancePaise));
  }
  const scope = viewer.scope;
  if (scope.level === "vendor") return list.filter((w) => w.party.id === scope.vendorId);
  return list.sort((a, b) => a.party.kind.localeCompare(b.party.kind) || a.name.localeCompare(b.name));
}

async function partyPath(party: PartyRef): Promise<string[]> {
  if (party.kind === "franchise" || party.kind === "distributor") {
    const org = await NetworkOrganisation.findById(party.id).select("path").lean<OrganisationRecord>();
    if (!org) throw new NotFoundError("Organisation");
    return [...org.path.map(String), String(org._id)];
  }
  return (await vendorOrgPath(String(party.id))).path;
}

/** Platform only: charge the yearly licence fee (CM-4) or record a top-up paid by bank transfer (FR-31). */
export async function walletAdjustment(
  viewer: NetworkViewer,
  input: { type: "licence_fee" | "top_up"; party: PartyRef; amountPaise?: number; reference: string; year?: number },
  context: AuditContext,
) {
  if (viewer.scope.level !== "platform") throw new AuthorizationError("Only the platform charges fees or records top-ups");
  const path = await partyPath(input.party);
  if (input.type === "licence_fee") {
    if (input.party.kind !== "franchise" && input.party.kind !== "distributor") {
      throw new ValidationError("Licence fees are charged to franchises and distributors");
    }
    const year = input.year ?? new Date().getFullYear();
    const amount = input.amountPaise ?? LICENCE_FEE_PAISE[input.party.kind];
    const posted = await postDrafts(
      licenceFeePostings(`licence:${input.party.id}:${year}`, input.party, amount, `Licence fee ${year}`),
      { orgPath: path },
    );
    if (posted === 0) throw new ValidationError(`The ${year} licence fee is already charged`);
  } else {
    if (!input.amountPaise || input.amountPaise <= 0) throw new ValidationError({ amountPaise: ["Enter the amount received"] });
    const posted = await postDrafts(walletTopUpPostings(`topup:${input.reference}`, input.party, input.amountPaise), {
      orgPath: path,
      sellerVendorId: input.party.kind === "seller" ? input.party.id! : undefined,
    });
    if (posted === 0) throw new ValidationError("That payment reference is already recorded");
  }
  await networkAudit(context, {
    action: "PAYMENT",
    resource: "networkWithdrawal",
    resourceId: String(input.party.id),
    summary: input.type === "licence_fee" ? "Licence fee charged" : `Top-up of ₹${((input.amountPaise ?? 0) / 100).toFixed(2)} recorded (${input.reference})`,
  });
}
