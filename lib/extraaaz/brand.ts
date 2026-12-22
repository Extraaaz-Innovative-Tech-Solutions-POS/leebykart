import type { OrganisationKind } from "@/lib/extraaaz/policy";

/**
 * Which brand a screen, document or email shows.
 *
 * A distributor that set no logo shows its franchise's; a franchise that set
 * nothing shows the platform's. A field a tier is not allowed to set (WL-8)
 * is skipped even if a value was saved before the policy changed, so tightening
 * the policy takes effect without anyone editing the tenants.
 */

export interface BrandFields {
  displayName?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  accentColor?: string | null;
  subdomain?: string | null;
  customDomain?: string | null;
  supportEmail?: string | null;
  supportPhone?: string | null;
  helpPage?: string | null;
  poweredByVisible?: boolean | null;
  senderName?: string | null;
  senderEmail?: string | null;
}

export interface TierPolicy {
  logo?: boolean;
  colors?: boolean;
  domain?: boolean;
  sender?: boolean;
}

export interface BrandPolicy {
  franchise?: TierPolicy;
  distributor?: TierPolicy;
}

export interface BrandSource {
  _id: { toString(): string };
  kind: OrganisationKind;
  name: string;
  brand?: BrandFields | null;
}

export interface ResolvedBrand {
  organisationId: string;
  name: string;
  logoUrl: string | null;
  primaryColor: string;
  accentColor: string;
  supportEmail: string | null;
  supportPhone: string | null;
  helpPage: string | null;
  poweredByVisible: boolean;
  senderName: string;
  host: string | null;
}

export const DEFAULT_PRIMARY = "#0f766e";
export const DEFAULT_ACCENT = "#1d4ed8";

const POLICY_FIELDS: Record<keyof TierPolicy, (keyof BrandFields)[]> = {
  logo: ["logoUrl"],
  colors: ["primaryColor", "accentColor"],
  domain: ["subdomain", "customDomain"],
  sender: ["senderName", "senderEmail"],
};

function allowed(kind: OrganisationKind, field: keyof BrandFields, policy: BrandPolicy | null | undefined) {
  if (kind === "platform") return true;
  const tier = kind === "franchise" ? policy?.franchise : policy?.distributor;
  for (const [flag, fields] of Object.entries(POLICY_FIELDS) as [keyof TierPolicy, (keyof BrandFields)[]][]) {
    if (fields.includes(field)) return tier?.[flag] !== false;
  }
  return true;
}

/** `chain` is nearest first: the tenant itself, then its parents, then the platform. */
export function resolveBrand(
  chain: readonly BrandSource[],
  policy: BrandPolicy | null | undefined,
  subdomainBase: string,
): ResolvedBrand {
  const self = chain[0];
  const pick = <K extends keyof BrandFields>(field: K): BrandFields[K] | undefined => {
    for (const org of chain) {
      const value = org.brand?.[field];
      if (value === undefined || value === null || value === "") continue;
      if (!allowed(org.kind, field, policy)) continue;
      return value;
    }
    return undefined;
  };
  const ownDomain = (field: "subdomain" | "customDomain") =>
    self && allowed(self.kind, field, policy) ? self.brand?.[field] || null : null;
  const customDomain = ownDomain("customDomain");
  const subdomain = ownDomain("subdomain");
  const name = (self?.brand?.displayName || self?.name || pick("displayName") || "Store") as string;
  return {
    organisationId: self ? String(self._id) : "",
    name,
    logoUrl: (pick("logoUrl") as string | undefined) ?? null,
    primaryColor: (pick("primaryColor") as string | undefined) ?? DEFAULT_PRIMARY,
    accentColor: (pick("accentColor") as string | undefined) ?? DEFAULT_ACCENT,
    supportEmail: (pick("supportEmail") as string | undefined) ?? null,
    supportPhone: (pick("supportPhone") as string | undefined) ?? null,
    helpPage: (self?.brand?.helpPage as string | undefined) ?? null,
    poweredByVisible: self?.brand?.poweredByVisible === true,
    senderName: (pick("senderName") as string | undefined) ?? name,
    host: customDomain || (subdomain ? `${subdomain}.${subdomainBase}` : null),
  };
}

/** The subdomain label of `host` under `base`, or null when the host is not one of ours. */
export function subdomainOf(host: string, base: string): string | null {
  const clean = host.toLowerCase().split(":")[0]!.replace(/\.$/, "");
  const suffix = `.${base.toLowerCase()}`;
  if (!clean.endsWith(suffix)) return null;
  const label = clean.slice(0, -suffix.length);
  return /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/.test(label) ? label : null;
}
