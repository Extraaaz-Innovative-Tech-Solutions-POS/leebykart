"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DataTable,
  Field,
  NativeSelect,
  Section,
  StatusBadge,
  netApi,
  shortDate,
  useNetworkData,
} from "@/components/extraaaz/network-ui";
import type { ViewerInfo } from "@/components/extraaaz/network-console";

interface VendorRow {
  _id: string;
  storeName: string;
  slug: string;
  status: string;
  network?: {
    organisationId?: string;
    kind?: string;
    joinedAt?: string;
    suspendedAt?: string | null;
    pan?: string;
    gstin?: string;
    ifsc?: string;
    kycApprovedAt?: string | null;
  };
}

export function VendorsPanel({ viewer }: { viewer: ViewerInfo }) {
  const [kind, setKind] = useState("");
  const { data, reload } = useNetworkData<{ vendors: VendorRow[] }>("/vendors", { kind });
  const { data: orgData } = useNetworkData<{ organisations: { _id: string; name: string; kind: string }[] }>("/organisations");
  const orgNames = new Map((orgData?.organisations ?? []).map((o) => [o._id, o.name]));
  const isPlatform = viewer.scope.level === "platform";
  const canAttach = isPlatform || (viewer.scope.level === "organisation" && viewer.memberRole === "owner");

  const suspend = async (v: VendorRow, suspended: boolean) => {
    const reason = suspended ? window.prompt(`Suspend ${v.storeName} in the network? Reason:`) : undefined;
    if (suspended && !reason) return;
    if (await netApi.post("/vendors", { action: "suspend", vendorId: v._id, suspended, reason })) await reload();
  };

  return (
    <div className="grid gap-4">
      {canAttach ? (
        <AttachVendor
          viewer={viewer}
          distributors={(orgData?.organisations ?? []).filter((o) => o.kind === "distributor")}
          onDone={reload}
        />
      ) : null}
      <Section
        title="Sellers and suppliers"
        actions={
          <NativeSelect
            value={kind}
            onChange={setKind}
            options={[
              { value: "", label: "Everyone" },
              { value: "seller", label: "Sellers" },
              { value: "supplier", label: "Suppliers" },
            ]}
          />
        }
      >
        <DataTable
          rows={data?.vendors}
          rowKey={(v) => v._id}
          empty="No sellers or suppliers in the network yet."
          columns={[
            { label: "Store", render: (v) => <span className="font-medium">{v.storeName}</span> },
            { label: "Role", render: (v) => v.network?.kind ?? "—" },
            {
              label: "Under",
              render: (v) =>
                v.network?.kind === "supplier" ? "Platform" : orgNames.get(String(v.network?.organisationId)) ?? "—",
            },
            { label: "Store status", render: (v) => <StatusBadge status={v.status} /> },
            { label: "Network", render: (v) => <StatusBadge status={v.network?.suspendedAt ? "suspended" : "active"} /> },
            { label: "Joined", render: (v) => shortDate(v.network?.joinedAt) },
            {
              label: "KYC",
              render: (v) =>
                v.network?.kycApprovedAt ? (
                  <StatusBadge status="approved" />
                ) : v.network?.pan ? (
                  canAttach ? (
                    <Button
                      size="sm"
                      title={`PAN ${v.network.pan} · GSTIN ${v.network.gstin ?? "—"} · IFSC ${v.network.ifsc ?? "—"}`}
                      onClick={async () => (await netApi.post("/vendors", { action: "decide_kyc", vendorId: v._id, approve: true })) && reload()}
                    >
                      Approve KYC
                    </Button>
                  ) : (
                    <StatusBadge status="pending" />
                  )
                ) : (
                  <span className="text-muted-foreground">not submitted</span>
                ),
            },
            {
              label: "Actions",
              render: (v) =>
                canAttach ? (
                  v.network?.suspendedAt ? (
                    <Button size="sm" variant="outline" onClick={() => suspend(v, false)}>
                      Reactivate
                    </Button>
                  ) : (
                    <Button size="sm" variant="destructive" onClick={() => suspend(v, true)}>
                      Suspend
                    </Button>
                  )
                ) : null,
            },
          ]}
        />
      </Section>
    </div>
  );
}

function AttachVendor({
  viewer,
  distributors,
  onDone,
}: {
  viewer: ViewerInfo;
  distributors: { _id: string; name: string }[];
  onDone: () => void;
}) {
  const isPlatform = viewer.scope.level === "platform";
  const { data: candidates, reload } = useNetworkData<{ vendors: VendorRow[] }>(isPlatform ? "/vendors" : null, {
    candidates: "1",
  });
  const [vendor, setVendor] = useState("");
  const [kind, setKind] = useState(isPlatform ? "supplier" : "seller");
  const [organisationId, setOrganisationId] = useState(
    viewer.scope.level === "organisation" && viewer.scope.kind === "distributor" ? viewer.scope.organisationId : "",
  );

  const submit = async () => {
    const ok = await netApi.post("/vendors", {
      action: "attach",
      vendor,
      kind,
      organisationId: kind === "seller" ? organisationId || undefined : undefined,
    });
    if (ok) {
      setVendor("");
      onDone();
      void reload();
    }
  };

  return (
    <Section title="Add a vendor to the network">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Vendor" hint={isPlatform ? undefined : "The vendor's store slug"}>
          {isPlatform ? (
            <NativeSelect
              value={vendor}
              onChange={setVendor}
              options={[
                { value: "", label: "Choose a vendor" },
                ...(candidates?.vendors ?? []).map((v) => ({ value: v._id, label: v.storeName })),
              ]}
            />
          ) : (
            <Input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="store-slug" />
          )}
        </Field>
        <Field label="Role">
          <NativeSelect
            value={kind}
            onChange={setKind}
            options={
              isPlatform
                ? [
                    { value: "supplier", label: "Supplier (under the platform)" },
                    { value: "seller", label: "Seller (under a distributor)" },
                  ]
                : [{ value: "seller", label: "Seller" }]
            }
          />
        </Field>
        {kind === "seller" && !(viewer.scope.level === "organisation" && viewer.scope.kind === "distributor") ? (
          <Field label="Distributor">
            <NativeSelect
              value={organisationId}
              onChange={setOrganisationId}
              options={[{ value: "", label: "Choose a distributor" }, ...distributors.map((d) => ({ value: d._id, label: d.name }))]}
            />
          </Field>
        ) : null}
      </div>
      <Button className="mt-3" onClick={submit} disabled={!vendor || (kind === "seller" && !organisationId)}>
        Add
      </Button>
    </Section>
  );
}
