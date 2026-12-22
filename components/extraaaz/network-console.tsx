"use client";

import { useEffect, useMemo, useState, type ComponentType } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NativeSelect, StatusBadge, setActiveOrganisation, useNetworkData } from "@/components/extraaaz/network-ui";
import { NETWORK_TABS } from "@/components/extraaaz/network-tabs";

export type ViewerScope =
  | { level: "platform" }
  | { level: "organisation"; organisationId: string; kind: "franchise" | "distributor" }
  | { level: "vendor"; vendorId: string; vendorKind: "seller" | "supplier"; organisationId: string | null };

export interface ViewerInfo {
  member: boolean;
  scope: ViewerScope;
  memberRole: "owner" | "finance" | "support" | "staff" | null;
  organisation: {
    _id: string;
    name: string;
    kind: string;
    status: string;
    kycDecision: string | null;
    kycSubmittedAt: string | null;
  } | null;
  memberships: { _id: string; name: string; kind: string; status: string }[];
  brand: {
    name: string;
    logoUrl: string | null;
    primaryColor: string;
    accentColor: string;
    supportEmail: string | null;
    poweredByVisible: boolean;
  };
}

export interface NetworkTab {
  key: string;
  label: string;
  /** Which viewers see the tab. */
  for: (viewer: ViewerInfo) => boolean;
  Panel: ComponentType<{ viewer: ViewerInfo; reloadViewer: () => void }>;
}

/** The whole network, as whoever is signed in may see it: one console for the platform, organisations and vendors. */
export function NetworkConsole({ heading }: { heading?: string }) {
  const [orgId, setOrgId] = useState<string | null>(null);
  const { data: viewer, error, reload } = useNetworkData<ViewerInfo>(`/me${orgId ? `?o=${orgId}` : ""}`);
  const tabs = useMemo(() => (viewer?.member ? NETWORK_TABS.filter((t) => t.for(viewer)) : []), [viewer]);
  const [tab, setTab] = useState<string>("");
  useEffect(() => {
    if (!tabs.length || tabs.some((t) => t.key === tab)) return;
    const wanted = new URLSearchParams(window.location.search).get("tab");
    setTab(tabs.some((t) => t.key === wanted) ? wanted! : tabs[0]!.key);
  }, [tabs, tab]);

  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>;
  if (!viewer) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  if (!viewer.member) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center">
        <h1 className="text-xl font-semibold">Not part of the network</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This account is not a member of any franchise or distributor. Open the invitation link you were sent while signed in with
          the invited email.
        </p>
      </div>
    );
  }

  const title =
    heading ??
    (viewer.scope.level === "platform"
      ? "Franchise network"
      : viewer.organisation
        ? `${viewer.organisation.name} (${viewer.organisation.kind})`
        : viewer.brand.name);

  return (
    <div className="grid gap-4" style={{ ["--network-primary" as string]: viewer.brand.primaryColor }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {viewer.scope.level !== "platform" && viewer.brand.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={viewer.brand.logoUrl} alt="" className="h-9 w-auto" />
          ) : null}
          <div>
            <h1 className="text-xl font-semibold" style={{ color: viewer.scope.level === "platform" ? undefined : viewer.brand.primaryColor }}>
              {title}
            </h1>
            {viewer.organisation ? (
              <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                <StatusBadge status={viewer.organisation.status} />
                <span>Your role: {viewer.memberRole}</span>
              </div>
            ) : null}
          </div>
        </div>
        {viewer.memberships.length > 1 ? (
          <NativeSelect
            value={viewer.organisation?._id ?? ""}
            onChange={(id) => {
              setActiveOrganisation(id);
              setOrgId(id);
            }}
            options={viewer.memberships.map((m) => ({ value: m._id, label: `${m.name} (${m.kind})` }))}
          />
        ) : null}
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex h-auto flex-wrap justify-start">
          {tabs.map((t) => (
            <TabsTrigger key={t.key} value={t.key}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((t) => (
          <TabsContent key={t.key} value={t.key} className="mt-4">
            {tab === t.key ? <t.Panel viewer={viewer} reloadViewer={reload} /> : null}
          </TabsContent>
        ))}
      </Tabs>
      {viewer.scope.level !== "platform" && viewer.brand.poweredByVisible ? (
        <p className="text-center text-xs text-muted-foreground">Powered by Lee by Kart</p>
      ) : null}
    </div>
  );
}
