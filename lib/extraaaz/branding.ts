import "server-only";

import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { DOMAINS } from "@/lib/extraaaz/policy";
import {
  resolveBrand,
  subdomainOf,
  type BrandPolicy,
  type BrandSource,
  type ResolvedBrand,
} from "@/lib/extraaaz/brand";

async function platformPolicy(): Promise<BrandPolicy | null> {
  const root = await NetworkOrganisation.findOne({ kind: "platform" })
    .select("brandPolicy")
    .lean<{ brandPolicy?: BrandPolicy }>();
  return root?.brandPolicy ?? null;
}

/** The brand an organisation shows, inherited up its tree. */
export async function brandForOrganisation(organisationId: string | null | undefined): Promise<ResolvedBrand> {
  const policy = await platformPolicy();
  if (!organisationId) {
    const root = await NetworkOrganisation.findOne({ kind: "platform" }).lean<OrganisationRecord>();
    return resolveBrand(root ? [root as BrandSource] : [], policy, DOMAINS.subdomainBase);
  }
  const org = await NetworkOrganisation.findById(organisationId).lean<OrganisationRecord>();
  if (!org) return resolveBrand([], policy, DOMAINS.subdomainBase);
  const ancestors = await NetworkOrganisation.find({ _id: { $in: org.path } }).lean<OrganisationRecord[]>();
  const byId = new Map(ancestors.map((a) => [String(a._id), a]));
  const chain = [org, ...[...org.path].reverse().map((id) => byId.get(String(id))).filter(Boolean)] as BrandSource[];
  return resolveBrand(chain, policy, DOMAINS.subdomainBase);
}

/** The organisation a request host belongs to (WL-2), or null for the platform's own host. */
export async function organisationForHost(host: string | null | undefined): Promise<OrganisationRecord | null> {
  if (!host) return null;
  const clean = host.toLowerCase().split(":")[0]!;
  const label = subdomainOf(clean, DOMAINS.subdomainBase);
  const query: Record<string, unknown> | null = label
    ? { "brand.subdomain": label, status: { $ne: "rejected" } }
    : DOMAINS.customDomainsEnabled
      ? { "brand.customDomain": clean, "brand.domainVerifiedAt": { $exists: true } }
      : null;
  if (!query) return null;
  return NetworkOrganisation.findOne(query).lean<OrganisationRecord>();
}
