import "server-only";

import { promises as dns } from "node:dns";
import { AuthorizationError, ConflictError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { networkAudit } from "@/lib/extraaaz/audit";
import type { BrandFields, BrandPolicy, TierPolicy } from "@/lib/extraaaz/brand";
import { brandForOrganisation } from "@/lib/extraaaz/branding";
import { loadVisibleOrganisation } from "@/lib/extraaaz/organisations";
import { DOMAINS } from "@/lib/extraaaz/policy";
import { canManageOrganisation } from "@/lib/extraaaz/tree";

/** Labels no tenant may take: they are ours, or they would confuse a customer. */
const RESERVED_SUBDOMAINS = new Set(["www", "api", "admin", "app", "mail", "smtp", "static", "cdn", "shop", "store", "help", "support", "network", "partners", "leebykart", "extraaaz"]);

const FIELD_FLAG: Partial<Record<keyof BrandFields, keyof TierPolicy>> = {
  logoUrl: "logo",
  primaryColor: "colors",
  accentColor: "colors",
  subdomain: "domain",
  customDomain: "domain",
  senderName: "sender",
  senderEmail: "sender",
};

export type BrandInput = BrandFields;

async function platformPolicy(): Promise<BrandPolicy> {
  const root = await NetworkOrganisation.findOne({ kind: "platform" }).select("brandPolicy").lean<{ brandPolicy?: BrandPolicy }>();
  return root?.brandPolicy ?? { franchise: {}, distributor: { logo: true, colors: true, domain: false, sender: false } };
}

/** The organisation's owner, a branch above it, or the platform. */
function assertCanBrand(viewer: NetworkViewer, org: OrganisationRecord) {
  if (viewer.scope.level === "platform") return;
  if (viewer.scope.level === "organisation") {
    if (viewer.scope.organisationId === String(org._id)) {
      if (viewer.memberRole !== "owner") throw new AuthorizationError("Only the organisation's owner changes its brand");
      return;
    }
    if (canManageOrganisation(viewer.scope, org)) return;
  }
  throw new AuthorizationError("You cannot change this organisation's brand");
}

const blank = (v: unknown) => v === undefined || v === null || v === "";

/**
 * Save an organisation's brand (WL-1, WL-5, WL-6). Fields the owner policy
 * withholds from the tier (WL-8) are refused rather than silently dropped, so
 * the person editing knows why the logo did not change.
 */
export async function saveBrand(viewer: NetworkViewer, organisationId: string, input: BrandInput, context: AuditContext) {
  const org = await loadVisibleOrganisation(viewer, organisationId);
  assertCanBrand(viewer, org);
  const policy = await platformPolicy();
  const tier: TierPolicy | undefined = org.kind === "franchise" ? policy.franchise : org.kind === "distributor" ? policy.distributor : undefined;

  const set: Record<string, unknown> = {};
  const unset: Record<string, ""> = {};
  for (const [field, value] of Object.entries(input) as [keyof BrandFields, unknown][]) {
    if (value === undefined) continue;
    const flag = FIELD_FLAG[field];
    if (flag && tier && tier[flag] === false && !blank(value)) {
      throw new AuthorizationError(`Your network does not let a ${org.kind} change its ${flag}`);
    }
    if (blank(value)) unset[`brand.${field}`] = "";
    else set[`brand.${field}`] = typeof value === "string" ? value.trim() : value;
  }

  const subdomain = typeof input.subdomain === "string" ? input.subdomain.trim().toLowerCase() : null;
  const current = (org.brand ?? {}) as BrandFields & { certificateStatus?: string };
  if (subdomain && subdomain !== current.subdomain) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/.test(subdomain)) throw new ValidationError("A subdomain is letters, digits and hyphens");
    if (RESERVED_SUBDOMAINS.has(subdomain)) throw new ValidationError(`“${subdomain}” is reserved`);
    const taken = await NetworkOrganisation.exists({ "brand.subdomain": subdomain, _id: { $ne: org._id } });
    if (taken) throw new ConflictError(`${subdomain}.${DOMAINS.subdomainBase} is already taken`);
    set["brand.subdomain"] = subdomain;
    set["brand.certificateStatus"] = "pending";
  }
  if (typeof input.customDomain === "string" && input.customDomain.trim() && input.customDomain.trim().toLowerCase() !== current.customDomain) {
    if (!DOMAINS.customDomainsEnabled) throw new ValidationError("Custom domains are not enabled yet; use a subdomain");
    const domain = input.customDomain.trim().toLowerCase();
    if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) throw new ValidationError("That is not a domain name");
    set["brand.customDomain"] = domain;
    set["brand.domainVerifiedAt"] = null;
    set["brand.certificateStatus"] = "pending";
  }
  for (const color of ["primaryColor", "accentColor"] as const) {
    const v = input[color];
    if (typeof v === "string" && v && !/^#[0-9a-fA-F]{6}$/.test(v)) throw new ValidationError("Colours are six-digit hex, like #0f766e");
  }
  if (typeof input.logoUrl === "string" && input.logoUrl && !/^(https:\/\/|\/)/.test(input.logoUrl)) {
    throw new ValidationError("The logo must be an https address or an uploaded file");
  }
  set["brand.publishedAt"] = new Date();

  await NetworkOrganisation.updateOne(
    { _id: org._id },
    { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) },
  );
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkOrganisation",
    resourceId: String(org._id),
    resourceName: org.name,
    summary: "Brand updated",
    before: { brand: current as Record<string, unknown> },
    after: { set, unset: Object.keys(unset) },
  });
  if (set["brand.subdomain"] || set["brand.customDomain"]) await checkDomain(viewer, organisationId).catch(() => undefined);
  return brandForOrganisation(String(org._id));
}

/** The platform decides which tiers may change logo, colours, domain, or sender (WL-8). */
export async function saveBrandPolicy(viewer: NetworkViewer, policy: BrandPolicy, context: AuditContext) {
  if (viewer.scope.level !== "platform") throw new AuthorizationError("Only the platform sets the brand policy");
  const root = await NetworkOrganisation.findOne({ kind: "platform" }).select("_id brandPolicy name").lean<OrganisationRecord>();
  if (!root) throw new ConflictError("The platform organisation does not exist yet");
  await NetworkOrganisation.updateOne({ _id: root._id }, { $set: { brandPolicy: policy } });
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkOrganisation",
    resourceId: String(root._id),
    resourceName: root.name,
    summary: "Brand policy changed",
    before: { brandPolicy: root.brandPolicy as Record<string, unknown> | undefined },
    after: { brandPolicy: policy as Record<string, unknown> },
  });
  return policy;
}

export async function getBrandPolicy() {
  return platformPolicy();
}

/**
 * Where the tenant's host stands (WL-2): does it resolve, and is it covered
 * by a certificate. Subdomains ride the platform's wildcard certificate, so a
 * subdomain that resolves is issued; a custom domain waits for its own.
 */
export async function checkDomain(viewer: NetworkViewer, organisationId: string) {
  const org = await loadVisibleOrganisation(viewer, organisationId);
  const brand = (org.brand ?? {}) as { subdomain?: string; customDomain?: string; certificateStatus?: string };
  const host = brand.customDomain || (brand.subdomain ? `${brand.subdomain}.${DOMAINS.subdomainBase}` : null);
  if (!host) return { host: null, resolves: false, certificateStatus: "none", target: DOMAINS.subdomainBase };
  let resolves = false;
  try {
    const answers = await Promise.race([
      dns.lookup(host, { all: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000)),
    ]);
    resolves = answers.length > 0;
  } catch {
    resolves = false;
  }
  const wildcard = process.env.EXTRAAAZ_WILDCARD_CERT !== "false";
  const certificateStatus = brand.customDomain
    ? resolves
      ? brand.certificateStatus === "issued"
        ? "issued"
        : "pending"
      : "pending"
    : resolves && wildcard
      ? "issued"
      : "pending";
  await NetworkOrganisation.updateOne({ _id: org._id }, { $set: { "brand.certificateStatus": certificateStatus } });
  return { host, resolves, certificateStatus, target: brand.customDomain ? `cname.${DOMAINS.subdomainBase}` : DOMAINS.subdomainBase };
}
