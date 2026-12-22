import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { encryptSecret } from "@/lib/auth/secret-box";
import { getSettings } from "@/models";
import { Vendor } from "@/models/vendor.model";
import {
  NetworkOrganisation,
  type MemberRole,
  type OrganisationRecord,
} from "@/models/network/organisation.model";
import { networkAudit } from "@/lib/extraaaz/audit";
import { checkKyc } from "@/lib/extraaaz/kyc";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import type { NetworkVendorKind, OrganisationKind } from "@/lib/extraaaz/policy";
import {
  assertParentAllowed,
  canManageOrganisation,
  childPath,
  TreeRuleError,
} from "@/lib/extraaaz/tree";
import { sendNetworkEmail } from "@/lib/extraaaz/notify";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "org";
}

async function uniqueSlug(base: string) {
  const root = slugify(base);
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? root : `${root}-${i + 1}`;
    if (!(await NetworkOrganisation.exists({ slug: candidate }))) return candidate;
  }
  return `${root}-${randomBytes(3).toString("hex")}`;
}

export function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** The single platform node every franchise hangs from; created on first use. */
export async function ensurePlatformRoot(): Promise<OrganisationRecord> {
  const existing = await NetworkOrganisation.findOne({ kind: "platform" }).lean<OrganisationRecord>();
  if (existing) return existing;
  const settings = await getSettings();
  const name = settings.general?.storeName || "Platform";
  try {
    const created = await NetworkOrganisation.create({
      kind: "platform",
      name,
      slug: "platform",
      status: "active",
      parentId: null,
      path: [],
      brand: { displayName: name },
    });
    return created.toObject() as OrganisationRecord;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      return (await NetworkOrganisation.findOne({ kind: "platform" }).lean<OrganisationRecord>())!;
    }
    throw error;
  }
}

export async function loadOrganisation(id: string): Promise<OrganisationRecord> {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Organisation");
  const org = await NetworkOrganisation.findById(id).lean<OrganisationRecord>();
  if (!org) throw new NotFoundError("Organisation");
  return org;
}

/** Load an organisation the viewer may read: itself, or one below it. */
export async function loadVisibleOrganisation(viewer: NetworkViewer, id: string) {
  const org = await loadOrganisation(id);
  if (viewer.scope.level === "platform") return org;
  if (viewer.scope.level === "organisation") {
    const mine = viewer.scope.organisationId;
    if (String(org._id) === mine || org.path.some((p) => String(p) === mine)) return org;
  }
  throw new NotFoundError("Organisation");
}

function assertCanManage(viewer: NetworkViewer, org: OrganisationRecord) {
  if (!canManageOrganisation(viewer.scope, org)) {
    throw new AuthorizationError("Only a parent organisation or the platform can do this");
  }
}

/** Whether any organisation on a path is suspended: new orders and withdrawals stop (FR-5). */
export async function isPathSuspended(path: ReadonlyArray<unknown>): Promise<boolean> {
  if (path.length === 0) return false;
  return Boolean(
    await NetworkOrganisation.exists({ _id: { $in: path.map(String) }, status: "suspended" } as Record<string, unknown>),
  );
}

export async function listOrganisations(
  viewer: NetworkViewer,
  filters: { kind?: OrganisationKind; status?: string; search?: string; parentId?: string } = {},
) {
  const query: Record<string, unknown> = { kind: { $ne: "platform" } };
  if (viewer.scope.level === "organisation") query.path = viewer.scope.organisationId;
  else if (viewer.scope.level === "vendor") return [];
  if (filters.kind) query.kind = filters.kind;
  if (filters.status) query.status = filters.status;
  if (filters.parentId) query.parentId = filters.parentId;
  if (filters.search) query.name = { $regex: escapeRegex(filters.search), $options: "i" };
  const orgs = await NetworkOrganisation.find(query)
    .select("-kyc.bank.accountSealed -invites.tokenHash")
    .sort({ kind: 1, name: 1 })
    .limit(500)
    .lean<OrganisationRecord[]>();
  const counts = await Vendor.aggregate<{ _id: Types.ObjectId; sellers: number; suppliers: number }>([
    { $match: { "network.organisationId": { $in: orgs.map((o) => o._id) } } },
    {
      $group: {
        _id: "$network.organisationId",
        sellers: { $sum: { $cond: [{ $eq: ["$network.kind", "seller"] }, 1, 0] } },
        suppliers: { $sum: { $cond: [{ $eq: ["$network.kind", "supplier"] }, 1, 0] } },
      },
    },
  ]);
  const byOrg = new Map(counts.map((c) => [String(c._id), c]));
  return orgs.map((org) => ({
    ...org,
    sellerCount: byOrg.get(String(org._id))?.sellers ?? 0,
    supplierCount: byOrg.get(String(org._id))?.suppliers ?? 0,
  }));
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function createOrganisation(
  viewer: NetworkViewer,
  input: {
    kind: Exclude<OrganisationKind, "platform">;
    name: string;
    parentId?: string;
    ownerEmail: string;
    territory?: { states?: string[]; pincodePrefixes?: string[] };
    commissionPlanId?: string;
  },
  context: AuditContext,
) {
  const parent = input.parentId
    ? await loadVisibleOrganisation(viewer, input.parentId)
    : input.kind === "franchise"
      ? await ensurePlatformRoot()
      : viewer.organisation ?? null;
  if (!parent) throw new ValidationError({ parentId: ["Choose the parent organisation"] });
  try {
    assertParentAllowed(input.kind, parent);
  } catch (error) {
    if (error instanceof TreeRuleError) throw new ValidationError({ parentId: [error.message] });
    throw error;
  }
  if (viewer.scope.level === "vendor") throw new AuthorizationError();
  if (viewer.scope.level === "organisation" && String(parent._id) !== viewer.scope.organisationId) {
    if (!canManageOrganisation(viewer.scope, parent)) throw new AuthorizationError();
  }

  const token = randomBytes(24).toString("base64url");
  const created = await NetworkOrganisation.create({
    kind: input.kind,
    name: input.name.trim(),
    slug: await uniqueSlug(input.name),
    parentId: parent._id,
    path: childPath(parent),
    status: "pending_kyc",
    territory: {
      states: input.territory?.states ?? [],
      pincodePrefixes: input.territory?.pincodePrefixes ?? [],
    },
    commissionPlanId: input.commissionPlanId || parent.commissionPlanId || null,
    invites: [
      {
        email: input.ownerEmail,
        role: "owner",
        tokenHash: hashInviteToken(token),
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      },
    ],
    brand: { displayName: input.name.trim() },
    createdBy: Types.ObjectId.isValid(viewer.userId) ? viewer.userId : undefined,
  });

  await networkAudit(context, {
    action: "CREATE",
    resource: "networkOrganisation",
    resourceId: String(created._id),
    resourceName: created.name,
    summary: `Created ${input.kind} ${created.name} under ${parent.name}`,
    after: { kind: input.kind, parentId: String(parent._id), ownerEmail: input.ownerEmail },
  });

  const inviteUrl = `${appUrl()}/network/join?token=${encodeURIComponent(token)}`;
  await sendNetworkEmail({
    organisationId: String(parent._id),
    to: input.ownerEmail,
    subject: `You are invited to run ${created.name}`,
    heading: `Join ${created.name}`,
    body: `You have been invited as the owner of the ${input.kind} ${created.name}. Sign in or create an account with this email, then open the link to accept. The link works for 7 days.`,
    actionLabel: "Accept invitation",
    actionUrl: inviteUrl,
    dedupeKey: `network:invite:${created._id}:${hashInviteToken(token).slice(0, 12)}`,
  });

  return { organisation: created.toObject() as OrganisationRecord, inviteUrl };
}

export async function inviteMember(
  viewer: NetworkViewer,
  organisationId: string,
  input: { email: string; role: MemberRole },
  context: AuditContext,
) {
  const org = await loadVisibleOrganisation(viewer, organisationId);
  const ownOrg = viewer.scope.level === "organisation" && viewer.scope.organisationId === String(org._id);
  if (!ownOrg) assertCanManage(viewer, org);
  if (ownOrg && viewer.memberRole !== "owner") throw new AuthorizationError("Only the owner invites members");
  const token = randomBytes(24).toString("base64url");
  await NetworkOrganisation.updateOne(
    { _id: org._id },
    {
      $push: {
        invites: {
          email: input.email.toLowerCase(),
          role: input.role,
          tokenHash: hashInviteToken(token),
          expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        },
      },
    },
  );
  const inviteUrl = `${appUrl()}/network/join?token=${encodeURIComponent(token)}`;
  await sendNetworkEmail({
    organisationId: String(org._id),
    to: input.email,
    subject: `Join ${org.brand?.displayName || org.name}`,
    heading: `You are invited to ${org.brand?.displayName || org.name}`,
    body: `You have been added as ${input.role}. Sign in with this email, then accept within 7 days.`,
    actionLabel: "Accept invitation",
    actionUrl: inviteUrl,
  });
  await networkAudit(context, {
    action: "INVITE_SENT",
    resource: "networkOrganisation",
    resourceId: String(org._id),
    resourceName: org.name,
    summary: `Invited ${input.email} as ${input.role}`,
  });
  return { inviteUrl };
}

export async function acceptInvite(token: string, user: { id: string; email: string }) {
  const tokenHash = hashInviteToken(token);
  const org = await NetworkOrganisation.findOne({ "invites.tokenHash": tokenHash });
  if (!org) throw new NotFoundError("Invitation");
  const invite = org.invites.find((i) => i.tokenHash === tokenHash);
  if (!invite || invite.acceptedAt) throw new ConflictError("This invitation has already been used");
  if (invite.expiresAt.getTime() < Date.now()) throw new ValidationError("This invitation has expired");
  if (invite.email !== user.email.toLowerCase()) {
    throw new AuthorizationError(`This invitation is for ${invite.email}. Sign in with that email.`);
  }
  const already = org.members.some((m) => String(m.userId) === user.id);
  await NetworkOrganisation.updateOne(
    { _id: org._id, "invites.tokenHash": tokenHash },
    {
      $set: {
        "invites.$.acceptedAt": new Date(),
        "invites.$.acceptedBy": user.id,
        "kyc.email": org.kyc?.email || user.email.toLowerCase(),
        "kyc.emailVerifiedAt": new Date(),
      },
      ...(already ? {} : { $push: { members: { userId: user.id, role: invite.role, addedAt: new Date() } } }),
    },
  );
  return { organisationId: String(org._id), name: org.name };
}

export async function submitKyc(
  viewer: NetworkViewer,
  organisationId: string,
  input: {
    legalName: string;
    gstin?: string;
    pan: string;
    phone?: string;
    bankAccountName: string;
    ifsc: string;
    accountNumber: string;
    agreementUrl: string;
    documents?: { label: string; url: string }[];
  },
  context: AuditContext,
) {
  const org = await loadVisibleOrganisation(viewer, organisationId);
  const own = viewer.scope.level === "organisation" && viewer.scope.organisationId === String(org._id);
  if (!own && viewer.scope.level !== "platform") throw new AuthorizationError();
  const check = checkKyc(input);
  if (!check.ok) throw new ValidationError({ kyc: check.problems });
  await NetworkOrganisation.updateOne(
    { _id: org._id },
    {
      $set: {
        "kyc.legalName": input.legalName.trim(),
        "kyc.gstin": input.gstin?.trim().toUpperCase() || undefined,
        "kyc.pan": input.pan.trim().toUpperCase(),
        "kyc.phone": input.phone?.trim(),
        "kyc.bank.accountName": input.bankAccountName.trim(),
        "kyc.bank.ifsc": input.ifsc.trim().toUpperCase(),
        "kyc.bank.accountLast4": input.accountNumber.slice(-4),
        "kyc.bank.accountSealed": encryptSecret(input.accountNumber, "NETWORK_ENCRYPTION_KEY"),
        "kyc.agreementUrl": input.agreementUrl.trim(),
        "kyc.documents": input.documents ?? [],
        "kyc.submittedAt": new Date(),
        "kyc.decision": "pending",
      },
    },
  );
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkOrganisation",
    resourceId: String(org._id),
    resourceName: org.name,
    summary: "KYC submitted for review",
    after: { pan: input.pan, gstin: input.gstin, ifsc: input.ifsc, accountLast4: input.accountNumber.slice(-4) },
  });
}

/** Phone OTP stand-in (FR-3): marks the phone verified once an SMS provider confirms it. */
export async function markPhoneVerified(organisationId: string, phone: string) {
  await NetworkOrganisation.updateOne(
    { _id: organisationId },
    { $set: { "kyc.phone": phone, "kyc.phoneVerifiedAt": new Date() } },
  );
}

export async function decideKyc(
  viewer: NetworkViewer,
  organisationId: string,
  input: { decision: "approved" | "rejected"; note?: string },
  context: AuditContext,
) {
  const org = await loadVisibleOrganisation(viewer, organisationId);
  assertCanManage(viewer, org);
  if (input.decision === "approved" && !org.kyc?.submittedAt) {
    throw new ValidationError("KYC has not been submitted yet");
  }
  await NetworkOrganisation.updateOne(
    { _id: org._id },
    {
      $set: {
        "kyc.decision": input.decision,
        "kyc.decidedAt": new Date(),
        "kyc.decidedBy": Types.ObjectId.isValid(viewer.userId) ? viewer.userId : undefined,
        "kyc.decisionNote": input.note,
        status: input.decision === "approved" ? "active" : "rejected",
      },
    },
  );
  await networkAudit(context, {
    action: input.decision === "approved" ? "APPROVAL" : "REJECTION",
    resource: "networkOrganisation",
    resourceId: String(org._id),
    resourceName: org.name,
    summary: `KYC ${input.decision}${input.note ? `: ${input.note}` : ""}`,
  });
}

export async function setSuspended(
  viewer: NetworkViewer,
  organisationId: string,
  input: { suspended: boolean; reason?: string },
  context: AuditContext,
) {
  const org = await loadVisibleOrganisation(viewer, organisationId);
  assertCanManage(viewer, org);
  if (input.suspended && !input.reason?.trim()) throw new ValidationError({ reason: ["Say why"] });
  await NetworkOrganisation.updateOne(
    { _id: org._id },
    input.suspended
      ? { $set: { status: "suspended", suspendedAt: new Date(), suspendedReason: input.reason } }
      : {
          $set: { status: org.kyc?.decision === "approved" ? "active" : "pending_kyc" },
          $unset: { suspendedAt: 1, suspendedReason: 1 },
        },
  );
  await networkAudit(context, {
    action: input.suspended ? "SUSPENSION" : "STATUS_CHANGE",
    resource: "networkOrganisation",
    resourceId: String(org._id),
    resourceName: org.name,
    summary: input.suspended ? `Suspended: ${input.reason}` : "Reactivated",
  });
}

/** Put an existing vendor into the network as a seller or supplier. */
export async function attachVendor(
  viewer: NetworkViewer,
  input: { vendorId: string; kind: NetworkVendorKind; organisationId?: string },
  context: AuditContext,
) {
  const vendor = await Vendor.findById(input.vendorId).select("_id storeName network").lean<{
    _id: Types.ObjectId;
    storeName: string;
    network?: { organisationId?: Types.ObjectId | null };
  }>();
  if (!vendor) throw new NotFoundError("Vendor");
  const parent =
    input.kind === "supplier"
      ? await ensurePlatformRoot()
      : input.organisationId
        ? await loadVisibleOrganisation(viewer, input.organisationId)
        : null;
  try {
    assertParentAllowed(input.kind, parent);
  } catch (error) {
    if (error instanceof TreeRuleError) throw new ValidationError({ organisationId: [error.message] });
    throw error;
  }
  if (input.kind === "supplier" && viewer.scope.level !== "platform") {
    throw new AuthorizationError("Only the platform adds suppliers");
  }
  if (
    viewer.scope.level === "organisation" &&
    parent &&
    String(parent._id) !== viewer.scope.organisationId &&
    !canManageOrganisation(viewer.scope, parent)
  ) {
    throw new AuthorizationError();
  }
  if (vendor.network?.organisationId && viewer.scope.level !== "platform") {
    throw new ConflictError("This vendor already belongs to the network. Transfers need the platform owner.");
  }
  await Vendor.updateOne(
    { _id: vendor._id },
    {
      $set: {
        network: {
          organisationId: parent!._id,
          kind: input.kind,
          joinedAt: new Date(),
          suspendedAt: null,
        },
      },
    },
  );
  await networkAudit(context, {
    action: "UPDATE",
    resource: "vendor",
    resourceId: String(vendor._id),
    resourceName: vendor.storeName,
    summary: `Joined the network as ${input.kind} under ${parent!.name}`,
    before: { organisationId: vendor.network?.organisationId ? String(vendor.network.organisationId) : null },
    after: { organisationId: String(parent!._id), kind: input.kind },
  });
}

export async function setVendorSuspended(
  viewer: NetworkViewer,
  vendorId: string,
  input: { suspended: boolean; reason?: string },
  context: AuditContext,
) {
  const vendor = await Vendor.findById(vendorId).select("_id storeName network").lean<{
    _id: Types.ObjectId;
    storeName: string;
    network?: { organisationId?: Types.ObjectId | null };
  }>();
  if (!vendor?.network?.organisationId) throw new NotFoundError("Network vendor");
  const parent = await loadVisibleOrganisation(viewer, String(vendor.network.organisationId));
  if (viewer.scope.level === "organisation" && viewer.scope.organisationId !== String(parent._id)) {
    if (!canManageOrganisation(viewer.scope, parent)) throw new AuthorizationError();
  }
  if (viewer.scope.level === "vendor") throw new AuthorizationError();
  await Vendor.updateOne(
    { _id: vendor._id },
    { $set: { "network.suspendedAt": input.suspended ? new Date() : null } },
  );
  await networkAudit(context, {
    action: input.suspended ? "SUSPENSION" : "STATUS_CHANGE",
    resource: "vendor",
    resourceId: String(vendor._id),
    resourceName: vendor.storeName,
    summary: input.suspended ? `Suspended in the network: ${input.reason ?? ""}` : "Reactivated in the network",
  });
}

/** A seller or supplier's own network KYC (FR-4): GST, PAN, IFSC and the signed agreement. */
export async function submitVendorKyc(
  viewer: NetworkViewer,
  input: { gstin?: string; pan: string; ifsc: string; accountName: string; accountNumber: string; agreementUrl: string },
  context: AuditContext,
) {
  if (viewer.scope.level !== "vendor") throw new AuthorizationError("Only the vendor submits its own KYC");
  const check = checkKyc({ legalName: input.accountName, ...input });
  if (!check.ok) throw new ValidationError({ kyc: check.problems });
  await Vendor.updateOne(
    { _id: viewer.scope.vendorId },
    {
      $set: {
        "network.gstin": input.gstin?.trim().toUpperCase() || undefined,
        "network.pan": input.pan.trim().toUpperCase(),
        "network.ifsc": input.ifsc.trim().toUpperCase(),
        "network.agreementUrl": input.agreementUrl.trim(),
        "network.kycApprovedAt": null,
        "bankDetails.accountName": input.accountName.trim(),
        "bankDetails.accountNumber": input.accountNumber.trim(),
        "bankDetails.routingNumber": input.ifsc.trim().toUpperCase(),
      },
    },
  );
  await networkAudit(context, {
    action: "UPDATE",
    resource: "vendor",
    resourceId: viewer.scope.vendorId,
    summary: "Network KYC submitted",
    after: { pan: input.pan, gstin: input.gstin, ifsc: input.ifsc, accountLast4: input.accountNumber.slice(-4) },
  });
}

/** The parent (or platform) approves a vendor's network KYC. */
export async function approveVendorKyc(viewer: NetworkViewer, vendorId: string, approve: boolean, context: AuditContext) {
  const vendor = await Vendor.findById(vendorId).select("storeName network").lean<{
    storeName: string;
    network?: { organisationId?: Types.ObjectId | null; pan?: string };
  }>();
  if (!vendor?.network?.organisationId) throw new NotFoundError("Network vendor");
  if (viewer.scope.level === "vendor") throw new AuthorizationError();
  if (viewer.scope.level === "organisation") {
    const parent = await loadVisibleOrganisation(viewer, String(vendor.network.organisationId));
    if (String(parent._id) !== viewer.scope.organisationId && !canManageOrganisation(viewer.scope, parent)) throw new AuthorizationError();
  }
  if (approve && !vendor.network.pan) throw new ValidationError("The vendor has not submitted KYC yet");
  await Vendor.updateOne({ _id: vendorId }, { $set: { "network.kycApprovedAt": approve ? new Date() : null } });
  await networkAudit(context, {
    action: approve ? "APPROVAL" : "REJECTION",
    resource: "vendor",
    resourceId: vendorId,
    resourceName: vendor.storeName,
    summary: approve ? "Network KYC approved" : "Network KYC rejected",
  });
}

/** Sellers and suppliers the viewer can see. */
export async function listNetworkVendors(viewer: NetworkViewer, kind?: NetworkVendorKind) {
  const query: Record<string, unknown> = { "network.kind": kind ?? { $exists: true } };
  if (viewer.scope.level === "organisation") {
    const ids = await NetworkOrganisation.find({
      $or: [{ _id: viewer.scope.organisationId }, { path: viewer.scope.organisationId }],
    }).distinct("_id");
    query["network.organisationId"] = { $in: ids };
  } else if (viewer.scope.level === "vendor") {
    query._id = viewer.scope.vendorId;
  }
  return Vendor.find(query)
    .select("_id storeName slug status logo userId network.organisationId network.kind network.joinedAt network.suspendedAt network.gstin network.pan network.ifsc network.agreementUrl network.kycApprovedAt network.apiKeyPrefix")
    .sort({ storeName: 1 })
    .limit(500)
    .lean();
}

/** The path a record owned by this vendor stores (its organisation's ancestors and itself). */
export async function vendorOrgPath(vendorId: string): Promise<{ path: string[]; organisationId: string | null; kind?: NetworkVendorKind; suspended: boolean }> {
  const vendor = await Vendor.findById(vendorId).select("network").lean<{
    network?: { organisationId?: Types.ObjectId | null; kind?: NetworkVendorKind; suspendedAt?: Date | null };
  }>();
  const orgId = vendor?.network?.organisationId;
  if (!orgId) return { path: [], organisationId: null, suspended: false };
  const org = await NetworkOrganisation.findById(orgId).select("path status").lean<OrganisationRecord>();
  if (!org) return { path: [], organisationId: null, suspended: false };
  const path = [...org.path.map(String), String(org._id)];
  return {
    path,
    organisationId: String(org._id),
    kind: vendor?.network?.kind,
    suspended: Boolean(vendor?.network?.suspendedAt) || (await isPathSuspended(path)),
  };
}

function appUrl() {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
}
