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

interface OrgRow {
  _id: string;
  kind: "franchise" | "distributor";
  name: string;
  parentId: string;
  status: string;
  sellerCount: number;
  supplierCount: number;
  kyc?: { decision?: string; submittedAt?: string; legalName?: string; gstin?: string; pan?: string };
  territory?: { states?: string[]; pincodePrefixes?: string[] };
  createdAt?: string;
}

export function OrganisationsPanel({ viewer }: { viewer: ViewerInfo }) {
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const { data, reload } = useNetworkData<{ organisations: OrgRow[] }>("/organisations", { kind, status, search });
  const orgs = data?.organisations;
  const canCreate = viewer.scope.level === "platform" || (viewer.scope.level === "organisation" && viewer.memberRole === "owner");

  const act = async (id: string, body: Record<string, unknown>, message: string) => {
    if (await netApi.post(`/organisations/${id}`, body, message)) await reload();
  };

  const names = new Map((orgs ?? []).map((o) => [o._id, o.name]));

  return (
    <div className="grid gap-4">
      {canCreate ? <CreateOrganisation viewer={viewer} parents={orgs ?? []} onCreated={reload} /> : null}
      <Section
        title="Franchises and distributors"
        actions={
          <>
            <Input className="h-9 w-44" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
            <NativeSelect
              value={kind}
              onChange={setKind}
              options={[
                { value: "", label: "All kinds" },
                { value: "franchise", label: "Franchises" },
                { value: "distributor", label: "Distributors" },
              ]}
            />
            <NativeSelect
              value={status}
              onChange={setStatus}
              options={[
                { value: "", label: "Any status" },
                { value: "pending_kyc", label: "Pending KYC" },
                { value: "active", label: "Active" },
                { value: "suspended", label: "Suspended" },
                { value: "rejected", label: "Rejected" },
              ]}
            />
          </>
        }
      >
        <DataTable
          rows={orgs}
          rowKey={(o) => o._id}
          empty="No organisations yet. Create the first franchise above."
          columns={[
            { label: "Name", render: (o) => <span className="font-medium">{o.name}</span> },
            { label: "Kind", render: (o) => o.kind },
            { label: "Parent", render: (o) => names.get(String(o.parentId)) ?? (o.kind === "franchise" ? "Platform" : "—") },
            { label: "Status", render: (o) => <StatusBadge status={o.status} /> },
            {
              label: "KYC",
              render: (o) =>
                o.kyc?.submittedAt ? (
                  <span title={`${o.kyc.legalName ?? ""} · PAN ${o.kyc.pan ?? "—"} · GSTIN ${o.kyc.gstin ?? "—"}`}>
                    <StatusBadge status={o.kyc.decision ?? "pending"} />
                  </span>
                ) : (
                  <span className="text-muted-foreground">not submitted</span>
                ),
            },
            { label: "Sellers", render: (o) => o.sellerCount },
            { label: "Territory", render: (o) => (o.territory?.states ?? []).join(", ") || "—" },
            { label: "Created", render: (o) => shortDate(o.createdAt) },
            {
              label: "Actions",
              render: (o) => (
                <div className="flex flex-wrap gap-1">
                  {o.kyc?.submittedAt && o.kyc.decision === "pending" ? (
                    <>
                      <Button size="sm" onClick={() => act(o._id, { action: "decide_kyc", decision: "approved" }, "Approved")}>
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const note = window.prompt("Why is the KYC rejected?");
                          if (note) void act(o._id, { action: "decide_kyc", decision: "rejected", note }, "Rejected");
                        }}
                      >
                        Reject
                      </Button>
                    </>
                  ) : null}
                  {o.status === "suspended" ? (
                    <Button size="sm" variant="outline" onClick={() => act(o._id, { action: "suspend", suspended: false }, "Reactivated")}>
                      Reactivate
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => {
                        const reason = window.prompt(`Suspend ${o.name}? New orders and withdrawals stop. Reason:`);
                        if (reason) void act(o._id, { action: "suspend", suspended: true, reason }, "Suspended");
                      }}
                    >
                      Suspend
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const email = window.prompt("Invite a member by email");
                      if (email) void act(o._id, { action: "invite", email, role: "staff" }, "Invitation sent");
                    }}
                  >
                    Invite
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Section>
    </div>
  );
}

function CreateOrganisation({
  viewer,
  parents,
  onCreated,
}: {
  viewer: ViewerInfo;
  parents: OrgRow[];
  onCreated: () => void;
}) {
  const ownKind = viewer.scope.level === "organisation" ? viewer.scope.kind : "platform";
  const [kind, setKind] = useState<"franchise" | "distributor">(ownKind === "franchise" ? "distributor" : "franchise");
  const [name, setName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [parentId, setParentId] = useState("");
  const [states, setStates] = useState("");
  const [pincodes, setPincodes] = useState("");
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const franchises = parents.filter((p) => p.kind === "franchise" && p.status !== "rejected");

  const submit = async () => {
    const result = await netApi.post<{ inviteUrl: string }>("/organisations", {
      kind,
      name,
      ownerEmail,
      parentId: kind === "distributor" && viewer.scope.level === "platform" ? parentId || undefined : undefined,
      territory: {
        states: states.split(",").map((s) => s.trim()).filter(Boolean),
        pincodePrefixes: pincodes.split(",").map((s) => s.trim()).filter(Boolean),
      },
    });
    if (result) {
      setInviteUrl(result.inviteUrl);
      setName("");
      setOwnerEmail("");
      onCreated();
    }
  };

  return (
    <Section title="Add an organisation">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Kind">
          <NativeSelect
            value={kind}
            onChange={(v) => setKind(v as "franchise" | "distributor")}
            options={
              ownKind === "platform"
                ? [
                    { value: "franchise", label: "Franchise (under the platform)" },
                    { value: "distributor", label: "Distributor (under a franchise)" },
                  ]
                : [{ value: "distributor", label: "Distributor" }]
            }
          />
        </Field>
        {kind === "distributor" && viewer.scope.level === "platform" ? (
          <Field label="Franchise">
            <NativeSelect
              value={parentId}
              onChange={setParentId}
              options={[{ value: "", label: "Choose a franchise" }, ...franchises.map((f) => ({ value: f._id, label: f.name }))]}
            />
          </Field>
        ) : null}
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="North India Franchise" />
        </Field>
        <Field label="Owner email" hint="They get an invitation link valid for 7 days">
          <Input type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} />
        </Field>
        <Field label="States" hint="Comma separated">
          <Input value={states} onChange={(e) => setStates(e.target.value)} placeholder="Delhi, Haryana" />
        </Field>
        <Field label="Pincode prefixes" hint="Comma separated, used for allocation">
          <Input value={pincodes} onChange={(e) => setPincodes(e.target.value)} placeholder="110, 122" />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button onClick={submit} disabled={!name || !ownerEmail}>
          Create and invite
        </Button>
        {inviteUrl ? (
          <span className="break-all text-xs text-muted-foreground">
            Invitation link: <code>{inviteUrl}</code>
          </span>
        ) : null}
      </div>
    </Section>
  );
}
