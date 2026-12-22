import "server-only";

import { Types } from "mongoose";
import { AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { NetworkWithdrawal, type NetworkWithdrawalRecord } from "@/models/network/withdrawal.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { Vendor } from "@/models/vendor.model";
import { SETTLEMENT, WITHDRAWAL_APPROVER } from "@/lib/extraaaz/policy";
import { withdrawalPostings, type PartyRef } from "@/lib/finance/waterfall";
import { postDrafts, walletSummary, ownWallet } from "@/lib/extraaaz/ledger";
import { networkAudit } from "@/lib/extraaaz/audit";
import { isPathSuspended, vendorOrgPath } from "@/lib/extraaaz/organisations";
import { requireMemberRole, type NetworkViewer } from "@/lib/extraaaz/access";
import { scopeFilter } from "@/lib/extraaaz/tree";
import { sendNetworkEmail, vendorEmail } from "@/lib/extraaaz/notify";

interface BankSnapshot {
  accountName?: string | null;
  ifsc?: string | null;
  accountLast4?: string | null;
}

/** The KYC bank on file for a wallet, and whether KYC is approved. */
async function kycBank(party: PartyRef): Promise<{ approved: boolean; bank: BankSnapshot; name: string; orgPath: string[]; email?: string; suspended: boolean }> {
  if (party.kind === "franchise" || party.kind === "distributor") {
    const org = await NetworkOrganisation.findById(party.id).lean<OrganisationRecord>();
    if (!org) throw new NotFoundError("Organisation");
    const path = [...org.path.map(String), String(org._id)];
    return {
      approved: org.kyc?.decision === "approved",
      bank: { accountName: org.kyc?.bank?.accountName, ifsc: org.kyc?.bank?.ifsc, accountLast4: org.kyc?.bank?.accountLast4 },
      name: org.name,
      orgPath: path,
      email: org.kyc?.email ?? undefined,
      suspended: org.status === "suspended" || (await isPathSuspended(path)),
    };
  }
  const vendor = await Vendor.findById(party.id)
    .select("storeName bankDetails network")
    .lean<{
      storeName: string;
      email?: string;
      bankDetails?: { accountName?: string; accountNumber?: string; routingNumber?: string };
      network?: { kycApprovedAt?: Date | null; ifsc?: string };
    }>();
  if (!vendor) throw new NotFoundError("Vendor");
  const where = await vendorOrgPath(String(party.id));
  return {
    approved: Boolean(vendor.network?.kycApprovedAt),
    bank: {
      accountName: vendor.bankDetails?.accountName,
      ifsc: vendor.network?.ifsc || vendor.bankDetails?.routingNumber,
      accountLast4: vendor.bankDetails?.accountNumber?.slice(-4),
    },
    name: vendor.storeName,
    orgPath: where.path,
    email: (await vendorEmail(String(party.id))) ?? undefined,
    suspended: where.suspended,
  };
}

function sameBank(a: BankSnapshot, b: BankSnapshot) {
  const norm = (v?: string | null) => (v ?? "").trim().toUpperCase();
  return norm(a.ifsc) === norm(b.ifsc) && norm(a.accountLast4) === norm(b.accountLast4) && norm(a.accountName) === norm(b.accountName);
}

export async function requestWithdrawal(viewer: NetworkViewer, amountPaise: number, context: AuditContext) {
  const party = ownWallet(viewer);
  if (!party) throw new ValidationError("The platform has no wallet to withdraw from");
  requireMemberRole(viewer, ["owner", "finance"]);
  if (!Number.isInteger(amountPaise) || amountPaise < SETTLEMENT.minimumWithdrawalPaise) {
    throw new ValidationError({ amountPaise: [`The minimum withdrawal is ₹${SETTLEMENT.minimumWithdrawalPaise / 100}`] });
  }
  const kyc = await kycBank(party);
  if (kyc.suspended) throw new AuthorizationError("Withdrawals are stopped while the account is suspended");
  if (!kyc.approved) throw new ValidationError("KYC must be approved before you can withdraw");
  if (!kyc.bank.ifsc || !kyc.bank.accountLast4) throw new ValidationError("Add bank details to your KYC first");
  const pending: Record<string, unknown> = { "party.kind": party.kind, "party.id": party.id, status: { $in: ["requested", "approved"] } };
  if (await NetworkWithdrawal.exists(pending)) {
    throw new ConflictError("A withdrawal is already waiting for approval");
  }
  const wallet = await walletSummary(party);
  if (amountPaise > wallet.availablePaise) {
    throw new ValidationError({ amountPaise: [`Only ₹${(wallet.availablePaise / 100).toFixed(2)} is available`] });
  }
  const [withdrawal] = await NetworkWithdrawal.create([
    {
      party: { kind: party.kind, id: party.id ?? undefined },
      partyName: kyc.name,
      orgPath: kyc.orgPath,
      sellerVendorId: party.kind === "seller" ? party.id ?? undefined : undefined,
      supplierVendorIds: party.kind === "supplier" && party.id ? [party.id] : [],
      amountPaise,
      bank: kyc.bank,
      requestedBy: Types.ObjectId.isValid(viewer.userId) ? viewer.userId : undefined,
    } as Record<string, unknown>,
  ]);
  if (!withdrawal) throw new ConflictError("The withdrawal could not be created");
  await postDrafts(withdrawalPostings(String(withdrawal._id), party, amountPaise, "hold"), {
    orgPath: kyc.orgPath,
    withdrawalId: withdrawal._id,
    sellerVendorId: party.kind === "seller" ? party.id! : undefined,
  });
  await networkAudit(context, {
    action: "CREATE",
    resource: "networkWithdrawal",
    resourceId: String(withdrawal._id),
    resourceName: kyc.name,
    summary: `Requested withdrawal of ₹${(amountPaise / 100).toFixed(2)}`,
  });
  return withdrawal.toObject();
}

export async function listWithdrawals(viewer: NetworkViewer, status?: string) {
  const query: Record<string, unknown> = { ...scopeFilter(viewer.scope, ["sellerVendorId", "supplierVendorIds"]) };
  if (viewer.scope.level === "organisation") {
    query.$or = [{ orgPath: viewer.scope.organisationId }, { "party.id": viewer.scope.organisationId }];
    delete query.orgPath;
  }
  if (status) query.status = status;
  return NetworkWithdrawal.find(query).sort({ createdAt: -1 }).limit(300).lean<NetworkWithdrawalRecord[]>();
}

/** Platform owner only (WITHDRAWAL_APPROVER): approve, mark paid with the bank reference, or reject. */
export async function decideWithdrawal(
  viewer: NetworkViewer,
  id: string,
  input: { decision: "approve" | "pay" | "reject"; utr?: string; note?: string },
  context: AuditContext,
) {
  if (WITHDRAWAL_APPROVER === "platform" && viewer.scope.level !== "platform") {
    throw new AuthorizationError("Only the platform owner approves withdrawals");
  }
  const w = await NetworkWithdrawal.findById(id).lean<NetworkWithdrawalRecord>();
  if (!w) throw new NotFoundError("Withdrawal");
  const party = { kind: w.party!.kind, id: w.party!.id } as PartyRef;
  const by = Types.ObjectId.isValid(viewer.userId) ? viewer.userId : undefined;
  if (input.decision === "approve") {
    if (w.status !== "requested") throw new ConflictError("Already decided");
    await NetworkWithdrawal.updateOne({ _id: w._id, status: "requested" }, { $set: { status: "approved", decidedBy: by, decidedAt: new Date(), note: input.note } });
  } else if (input.decision === "pay") {
    if (w.status !== "approved" && w.status !== "requested") throw new ConflictError("Only an open withdrawal can be paid");
    if (!input.utr?.trim()) throw new ValidationError({ utr: ["Enter the bank transfer reference (UTR)"] });
    const kyc = await kycBank(party);
    if (!sameBank(kyc.bank, w.bank ?? {})) {
      throw new ConflictError("The bank account changed since this request. Reject it and ask for a new one.");
    }
    const updated = await NetworkWithdrawal.updateOne(
      { _id: w._id, status: { $in: ["requested", "approved"] } },
      { $set: { status: "paid", paidAt: new Date(), utr: input.utr.trim(), decidedBy: by, decidedAt: w.decidedAt ?? new Date() } },
    );
    if (updated.modifiedCount === 0) throw new ConflictError("Already decided");
    await postDrafts(withdrawalPostings(String(w._id), party, w.amountPaise, "paid"), { orgPath: w.orgPath ?? [], withdrawalId: w._id });
    if (kyc.email) {
      await sendNetworkEmail({
        organisationId: party.kind === "franchise" || party.kind === "distributor" ? party.id : (w.orgPath ?? []).at(-1) ?? null,
        to: kyc.email,
        subject: "Your withdrawal has been paid",
        heading: "Withdrawal paid",
        body: `₹${(w.amountPaise / 100).toFixed(2)} was sent to the account ending ${w.bank?.accountLast4}. Reference: ${input.utr}.`,
        dedupeKey: `network:withdrawal-paid:${w._id}`,
      });
    }
  } else {
    if (w.status === "paid" || w.status === "rejected") throw new ConflictError("Already decided");
    const updated = await NetworkWithdrawal.updateOne(
      { _id: w._id, status: { $in: ["requested", "approved"] } },
      { $set: { status: "rejected", decidedBy: by, decidedAt: new Date(), note: input.note } },
    );
    if (updated.modifiedCount === 0) throw new ConflictError("Already decided");
    await postDrafts(withdrawalPostings(String(w._id), party, w.amountPaise, "released"), { orgPath: w.orgPath ?? [], withdrawalId: w._id });
  }
  await networkAudit(context, {
    action: input.decision === "reject" ? "REJECTION" : input.decision === "pay" ? "PAYMENT" : "APPROVAL",
    resource: "networkWithdrawal",
    resourceId: String(w._id),
    resourceName: w.partyName ?? undefined,
    summary: `Withdrawal ${input.decision === "pay" ? "paid" : input.decision + "d"}: ₹${(w.amountPaise / 100).toFixed(2)}`,
    metadata: input.utr ? { utr: input.utr } : undefined,
  });
}
