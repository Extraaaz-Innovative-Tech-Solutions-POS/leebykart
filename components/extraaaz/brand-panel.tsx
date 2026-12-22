"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, NativeSelect, Section, StatusBadge, netApi, useNetworkData } from "@/components/extraaaz/network-ui";
import type { ViewerInfo } from "@/components/extraaaz/network-console";

interface BrandFields {
  displayName?: string;
  logoUrl?: string;
  primaryColor?: string;
  accentColor?: string;
  subdomain?: string;
  customDomain?: string;
  supportEmail?: string;
  supportPhone?: string;
  helpPage?: string;
  poweredByVisible?: boolean;
  senderName?: string;
  senderEmail?: string;
  certificateStatus?: string;
}

type Tier = { logo: boolean; colors: boolean; domain: boolean; sender: boolean };

interface BrandData {
  organisation: { _id: string; name: string; kind: string; brand: BrandFields };
  resolved: { name: string; logoUrl: string | null; primaryColor: string; accentColor: string; host: string | null; poweredByVisible: boolean };
  policy: { franchise?: Partial<Tier>; distributor?: Partial<Tier> };
}

const TEXT_FIELDS: { key: keyof BrandFields; label: string; flag?: keyof Tier; hint?: string }[] = [
  { key: "displayName", label: "Display name" },
  { key: "logoUrl", label: "Logo URL", flag: "logo", hint: "An https address or an uploaded file path" },
  { key: "primaryColor", label: "Primary colour", flag: "colors", hint: "#0f766e" },
  { key: "accentColor", label: "Accent colour", flag: "colors", hint: "#1d4ed8" },
  { key: "subdomain", label: "Subdomain", flag: "domain" },
  { key: "supportEmail", label: "Support email" },
  { key: "supportPhone", label: "Support phone" },
  { key: "senderName", label: "Email sender name", flag: "sender" },
  { key: "senderEmail", label: "Email reply-to", flag: "sender" },
];

/** WL-1..WL-8: an organisation's brand, its host and certificate, and (for the platform) what each tier may change. */
export function BrandPanel({ viewer }: { viewer: ViewerInfo }) {
  const { data: orgs } = useNetworkData<{ organisations: { _id: string; name: string; kind: string }[] }>(viewer.scope.level === "platform" || (viewer.scope.level === "organisation" && viewer.scope.kind === "franchise") ? "/organisations" : null);
  const { data: root } = useNetworkData<{ organisations: { _id: string }[] }>(viewer.scope.level === "platform" ? "/organisations" : null, { kind: "platform" });
  const rootId = root?.organisations?.[0]?._id ?? "";
  const ownId = viewer.scope.level === "organisation" ? viewer.scope.organisationId : rootId;
  const [orgId, setOrgId] = useState(ownId);
  useEffect(() => {
    if (!orgId && ownId) setOrgId(ownId);
    else if (!orgId && orgs?.organisations?.length) setOrgId(orgs.organisations[0]!._id);
  }, [orgs, orgId, ownId]);

  return (
    <div className="grid gap-4">
      {orgs?.organisations?.length || rootId ? (
        <Section title="Organisation">
          <NativeSelect
            value={orgId}
            onChange={setOrgId}
            options={[
              ...(ownId ? [{ value: ownId, label: rootId === ownId ? "Platform (default brand)" : "My organisation" }] : []),
              ...(orgs?.organisations ?? []).filter((o) => o._id !== ownId).map((o) => ({ value: o._id, label: `${o.name} (${o.kind})` })),
            ]}
          />
        </Section>
      ) : null}
      {orgId ? <BrandEditor key={orgId} orgId={orgId} /> : <p className="text-sm text-muted-foreground">Create an organisation first.</p>}
      {viewer.scope.level === "platform" ? <PolicyEditor /> : null}
    </div>
  );
}

function BrandEditor({ orgId }: { orgId: string }) {
  const { data, reload } = useNetworkData<BrandData>(`/organisations/${orgId}`, { brand: "1" });
  const [form, setForm] = useState<BrandFields>({});
  const [domain, setDomain] = useState<{ host: string | null; resolves: boolean; certificateStatus: string; target: string } | null>(null);
  useEffect(() => {
    if (data) setForm(data.organisation.brand ?? {});
  }, [data]);
  if (!data) return <Section title="Brand">Loading…</Section>;

  const kind = data.organisation.kind as "platform" | "franchise" | "distributor";
  const tier = kind === "franchise" ? data.policy.franchise : kind === "distributor" ? data.policy.distributor : undefined;
  const locked = (flag?: keyof Tier) => Boolean(flag && tier && tier[flag] === false);

  const save = async () => {
    const body: Record<string, unknown> = { action: "brand" };
    for (const f of TEXT_FIELDS) if (!locked(f.flag)) body[f.key] = (form[f.key] as string | undefined) ?? "";
    body.helpPage = form.helpPage ?? "";
    body.poweredByVisible = Boolean(form.poweredByVisible);
    if (await netApi.post(`/organisations/${orgId}`, body, "Brand saved")) void reload();
  };
  const check = async () => {
    const result = await netApi.post<{ host: string | null; resolves: boolean; certificateStatus: string; target: string }>(`/organisations/${orgId}`, { action: "check_domain" }, "Domain checked");
    if (result) setDomain(result);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <Section title={`Brand — ${data.organisation.name}`} actions={<Button size="sm" onClick={() => void save()}>Save</Button>}>
        <div className="grid gap-3 sm:grid-cols-2">
          {TEXT_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} hint={locked(f.flag) ? "Your network owner does not let this tier change it" : f.hint}>
              <Input
                disabled={locked(f.flag)}
                value={(form[f.key] as string | undefined) ?? ""}
                onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
              />
            </Field>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={Boolean(form.poweredByVisible)} onChange={(e) => setForm((prev) => ({ ...prev, poweredByVisible: e.target.checked }))} />
            Show “Powered by Lee by Kart”
          </label>
        </div>
        <div className="mt-3">
          <Field label="Help page" hint="Plain text shown to your sellers; the seller help assistant answers from it.">
            <textarea className="min-h-32 rounded-md border border-input bg-background p-2 text-sm" value={form.helpPage ?? ""} onChange={(e) => setForm((prev) => ({ ...prev, helpPage: e.target.value }))} />
          </Field>
        </div>
      </Section>
      <div className="grid gap-4">
        <Section title="Preview">
          <div className="rounded-md border p-4" style={{ borderTop: `4px solid ${data.resolved.primaryColor}` }}>
            {data.resolved.logoUrl ? <img src={data.resolved.logoUrl} alt="" className="mb-2 h-8 object-contain" /> : null}
            <div className="text-lg font-semibold" style={{ color: data.resolved.primaryColor }}>{data.resolved.name}</div>
            <button className="mt-2 rounded px-3 py-1 text-sm text-white" style={{ background: data.resolved.accentColor }}>Button</button>
            {data.resolved.poweredByVisible ? <div className="mt-3 text-xs text-muted-foreground">Powered by Lee by Kart</div> : null}
          </div>
        </Section>
        <Section title="Domain & certificate" actions={<Button size="sm" variant="outline" onClick={() => void check()}>Check now</Button>}>
          <div className="grid gap-1 text-sm">
            <div>Host: {data.resolved.host ?? "—"}</div>
            <div className="flex items-center gap-2">Certificate: <StatusBadge status={domain?.certificateStatus ?? data.organisation.brand.certificateStatus ?? "none"} /></div>
            {domain ? <div>DNS: {domain.resolves ? "resolves" : `not yet — point it at ${domain.target}`}</div> : null}
          </div>
        </Section>
      </div>
    </div>
  );
}

function PolicyEditor() {
  const { data, reload } = useNetworkData<{ organisations: { _id: string; kind: string }[] }>("/organisations", { kind: "platform" });
  const rootId = data?.organisations?.find((o) => o.kind === "platform")?._id;
  const { data: brand } = useNetworkData<BrandData>(rootId ? `/organisations/${rootId}` : null, { brand: "1" });
  const [policy, setPolicy] = useState<{ franchise: Tier; distributor: Tier } | null>(null);
  useEffect(() => {
    if (brand) {
      const full = (t?: Partial<Tier>, d?: Partial<Tier>): Tier => ({ logo: t?.logo ?? d?.logo ?? true, colors: t?.colors ?? d?.colors ?? true, domain: t?.domain ?? d?.domain ?? true, sender: t?.sender ?? d?.sender ?? true });
      setPolicy({ franchise: full(brand.policy.franchise), distributor: full(brand.policy.distributor, { domain: false, sender: false }) });
    }
  }, [brand]);
  if (!rootId || !policy) return null;
  const toggle = (tier: "franchise" | "distributor", flag: keyof Tier) =>
    setPolicy((p) => (p ? { ...p, [tier]: { ...p[tier], [flag]: !p[tier][flag] } } : p));
  return (
    <Section
      title="What each tier may brand"
      actions={<Button size="sm" onClick={async () => { if (await netApi.post(`/organisations/${rootId}`, { action: "brand_policy", ...policy }, "Brand policy saved")) void reload(); }}>Save policy</Button>}
    >
      <div className="grid gap-2 text-sm">
        {(["franchise", "distributor"] as const).map((tier) => (
          <div key={tier} className="flex flex-wrap items-center gap-4">
            <span className="w-24 font-medium capitalize">{tier}</span>
            {(["logo", "colors", "domain", "sender"] as const).map((flag) => (
              <label key={flag} className="flex items-center gap-1">
                <input type="checkbox" checked={policy[tier][flag]} onChange={() => toggle(tier, flag)} />
                {flag}
              </label>
            ))}
          </div>
        ))}
      </div>
    </Section>
  );
}
