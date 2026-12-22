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
  rupees,
  shortDate,
  useNetworkData,
} from "@/components/extraaaz/network-ui";
import type { ViewerInfo } from "@/components/extraaaz/network-console";

interface Plan {
  _id: string;
  planKey: string;
  name: string;
  version: number;
  status: string;
  type: "percent" | "slab" | "category";
  base: { platformBp: number; franchiseBp: number; distributorBp: number };
  slabs?: Array<{ minPaise: number; platformBp?: number; franchiseBp?: number; distributorBp?: number }>;
  bands: { franchise: { minBp: number; maxBp: number }; distributor: { minBp: number; maxBp: number } };
  activatedAt?: string;
}

const pct = (bp?: number) => (bp == null ? "—" : `${(bp / 100).toFixed(2)}%`);

export function CommissionPlansPanel({ viewer }: { viewer: ViewerInfo }) {
  const { data, reload } = useNetworkData<{ plans: Plan[] }>("/commission-plans");
  const { data: orgData, reload: reloadOrgs } = useNetworkData<{
    organisations: { _id: string; name: string; kind: string; commissionPlanId?: string; rateBp?: number | null }[];
  }>("/organisations");
  const isPlatform = viewer.scope.level === "platform";
  const active = (data?.plans ?? []).filter((p) => p.status === "active");
  const planName = new Map((data?.plans ?? []).map((p) => [p._id, `${p.name} v${p.version}`]));

  const assign = async (organisationId: string, body: Record<string, unknown>) => {
    if (await netApi.post("/commission-plans", { action: "assign", organisationId, ...body }, "Commission terms saved")) await reloadOrgs();
  };

  return (
    <div className="grid gap-4">
      {isPlatform ? <PlanEditor onSaved={reload} plans={data?.plans ?? []} /> : null}
      <Section title="Commission plans">
        <DataTable
          rows={data?.plans}
          rowKey={(p) => p._id}
          columns={[
            { label: "Plan", render: (p) => <span className="font-medium">{p.name}</span> },
            { label: "Version", render: (p) => `v${p.version}` },
            { label: "Type", render: (p) => p.type },
            { label: "Status", render: (p) => <StatusBadge status={p.status} /> },
            { label: "Platform", render: (p) => pct(p.base.platformBp) },
            { label: "Franchise", render: (p) => `${pct(p.base.franchiseBp)} (${pct(p.bands.franchise.minBp)}–${pct(p.bands.franchise.maxBp)})` },
            { label: "Distributor", render: (p) => `${pct(p.base.distributorBp)} (${pct(p.bands.distributor.minBp)}–${pct(p.bands.distributor.maxBp)})` },
            { label: "Activated", render: (p) => shortDate(p.activatedAt) },
            {
              label: "",
              render: (p) =>
                isPlatform && p.status === "draft" ? (
                  <Button size="sm" onClick={async () => (await netApi.post("/commission-plans", { action: "activate", planId: p._id })) && reload()}>
                    Activate
                  </Button>
                ) : null,
            },
          ]}
        />
      </Section>
      <Section title="Terms per organisation">
        <p className="mb-2 text-sm text-muted-foreground">
          A parent sets each child&apos;s own rate inside the plan&apos;s band. Leave the rate empty to use the plan rate.
        </p>
        <DataTable
          rows={(orgData?.organisations ?? []).filter((o) => isPlatform || o.kind === "distributor")}
          rowKey={(o) => o._id}
          columns={[
            { label: "Organisation", render: (o) => `${o.name} (${o.kind})` },
            { label: "Plan", render: (o) => (o.commissionPlanId ? planName.get(String(o.commissionPlanId)) ?? "inherited" : "inherited") },
            { label: "Own rate", render: (o) => pct(o.rateBp ?? undefined) },
            {
              label: "Change",
              render: (o) => (
                <div className="flex flex-wrap gap-1">
                  {isPlatform ? (
                    <NativeSelect
                      value=""
                      onChange={(planId) => planId && assign(o._id, { planId })}
                      options={[{ value: "", label: "Assign plan…" }, ...active.map((p) => ({ value: p._id, label: `${p.name} v${p.version}` }))]}
                    />
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const value = window.prompt(`${o.name}: own rate in percent (empty to clear)`);
                      if (value === null) return;
                      void assign(o._id, { rateBp: value.trim() === "" ? null : Math.round(Number(value) * 100) });
                    }}
                  >
                    Set rate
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

function PlanEditor({ onSaved, plans }: { onSaved: () => void; plans: Plan[] }) {
  const [planKey, setPlanKey] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState<"percent" | "slab">("percent");
  const [base, setBase] = useState({ platform: "5", franchise: "3", distributor: "2" });
  const [bands, setBands] = useState({ fMin: "1", fMax: "6", dMin: "0.5", dMax: "4" });
  const [slab, setSlab] = useState({ min: "5000", platform: "4" });
  const toBp = (v: string) => Math.round(Number(v) * 100);
  const keys = [...new Map(plans.map((p) => [p.planKey, p.name])).entries()];

  const save = async () => {
    const ok = await netApi.post(
      "/commission-plans",
      {
        action: "save_draft",
        planKey: planKey || undefined,
        name: name || plans.find((p) => p.planKey === planKey)?.name || "Plan",
        type,
        base: { platformBp: toBp(base.platform), franchiseBp: toBp(base.franchise), distributorBp: toBp(base.distributor) },
        slabs: type === "slab" ? [{ minPaise: Math.round(Number(slab.min) * 100), platformBp: toBp(slab.platform) }] : [],
        bands: {
          franchise: { minBp: toBp(bands.fMin), maxBp: toBp(bands.fMax) },
          distributor: { minBp: toBp(bands.dMin), maxBp: toBp(bands.dMax) },
        },
      },
      "Draft saved. Activate it to use it.",
    );
    if (ok) onSaved();
  };

  return (
    <Section title="Draft a plan or a new version">
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Plan">
          <NativeSelect value={planKey} onChange={setPlanKey} options={[{ value: "", label: "New plan" }, ...keys.map(([k, n]) => ({ value: k, label: `New version of ${n}` }))]} />
        </Field>
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Launch plan" />
        </Field>
        <Field label="Type">
          <NativeSelect value={type} onChange={(v) => setType(v as "percent" | "slab")} options={[{ value: "percent", label: "Percent" }, { value: "slab", label: "Slab" }]} />
        </Field>
        <div />
        <Field label="Platform %"><Input value={base.platform} onChange={(e) => setBase({ ...base, platform: e.target.value })} /></Field>
        <Field label="Franchise %"><Input value={base.franchise} onChange={(e) => setBase({ ...base, franchise: e.target.value })} /></Field>
        <Field label="Distributor %"><Input value={base.distributor} onChange={(e) => setBase({ ...base, distributor: e.target.value })} /></Field>
        <div />
        <Field label="Franchise band %" hint="min – max">
          <div className="flex gap-1">
            <Input value={bands.fMin} onChange={(e) => setBands({ ...bands, fMin: e.target.value })} />
            <Input value={bands.fMax} onChange={(e) => setBands({ ...bands, fMax: e.target.value })} />
          </div>
        </Field>
        <Field label="Distributor band %" hint="min – max">
          <div className="flex gap-1">
            <Input value={bands.dMin} onChange={(e) => setBands({ ...bands, dMin: e.target.value })} />
            <Input value={bands.dMax} onChange={(e) => setBands({ ...bands, dMax: e.target.value })} />
          </div>
        </Field>
        {type === "slab" ? (
          <>
            <Field label="Slab from ₹"><Input value={slab.min} onChange={(e) => setSlab({ ...slab, min: e.target.value })} /></Field>
            <Field label="Slab platform %"><Input value={slab.platform} onChange={(e) => setSlab({ ...slab, platform: e.target.value })} /></Field>
          </>
        ) : null}
      </div>
      <Button className="mt-3" onClick={save}>Save draft</Button>
    </Section>
  );
}

interface WalletRow {
  party: { kind: string; id: string };
  name: string;
  balancePaise: number;
  heldPaise: number;
}

export function WalletsPanel({ viewer }: { viewer: ViewerInfo }) {
  const [party, setParty] = useState<string>("");
  const { data, reload } = useNetworkData<{
    summary: { balancePaise: number; heldPaise: number; availablePaise: number; pendingWithdrawalPaise: number } | null;
    own: { kind: string; id: string } | null;
    wallets: WalletRow[];
  }>("/wallets", { party: party || undefined });
  const { data: statement } = useNetworkData<{ rows: Array<{ key: string; date: string; event: string; note: string; creditPaise: number; debitPaise: number; runningPaise: number; availableAt: string | null }> }>(
    data?.summary ? "/statements" : null,
    { party: party || undefined },
  );
  const isPlatform = viewer.scope.level === "platform";
  const link = (format: string) => `/api/extraaaz/statements?format=${format}${party ? `&party=${encodeURIComponent(party)}` : ""}`;

  return (
    <div className="grid gap-4">
      {data?.summary ? (
        <Section
          title={party ? `Wallet: ${data.wallets.find((w) => `${w.party.kind}:${w.party.id}` === party)?.name ?? party}` : "Your wallet"}
          actions={
            <>
              <Button size="sm" variant="outline" asChild><a href={link("csv")}>CSV</a></Button>
              <Button size="sm" variant="outline" asChild><a href={link("xls")}>Excel</a></Button>
              <Button size="sm" variant="outline" asChild><a href={link("pdf")}>PDF</a></Button>
              {party ? <Button size="sm" variant="ghost" onClick={() => setParty("")}>Back</Button> : null}
            </>
          }
        >
          <div className="mb-4 grid gap-3 sm:grid-cols-4">
            <Stat label="Balance" value={rupees(data.summary.balancePaise)} />
            <Stat label="On hold (until delivery + cycle)" value={rupees(data.summary.heldPaise)} />
            <Stat label="Available" value={rupees(data.summary.availablePaise)} />
            <Stat label="Withdrawal pending" value={rupees(data.summary.pendingWithdrawalPaise)} />
          </div>
          <DataTable
            rows={statement?.rows}
            rowKey={(r) => r.key}
            empty="No money movements yet."
            columns={[
              { label: "Date", render: (r) => shortDate(r.date) },
              { label: "What", render: (r) => r.note || r.event },
              { label: "Credit", render: (r) => (r.creditPaise ? rupees(r.creditPaise) : ""), className: "text-right" },
              { label: "Debit", render: (r) => (r.debitPaise ? rupees(r.debitPaise) : ""), className: "text-right" },
              { label: "Balance", render: (r) => rupees(r.runningPaise), className: "text-right" },
              { label: "Available", render: (r) => (r.event === "sale" ? (r.availableAt ? shortDate(r.availableAt) : "on delivery") : "") },
            ]}
          />
        </Section>
      ) : null}
      {viewer.scope.level !== "vendor" ? (
        <Section title="Wallets in your network">
          <DataTable
            rows={data?.wallets}
            rowKey={(w) => `${w.party.kind}:${w.party.id}`}
            empty="No wallet has moved yet."
            columns={[
              { label: "Holder", render: (w) => <span className="font-medium">{w.name}</span> },
              { label: "Kind", render: (w) => w.party.kind },
              { label: "Balance", render: (w) => rupees(w.balancePaise), className: "text-right" },
              { label: "On hold", render: (w) => rupees(w.heldPaise), className: "text-right" },
              {
                label: "",
                render: (w) => (
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" onClick={() => setParty(`${w.party.kind}:${w.party.id}`)}>Statement</Button>
                    {isPlatform ? <AdjustButtons party={`${w.party.kind}:${w.party.id}`} kind={w.party.kind} onDone={reload} /> : null}
                  </div>
                ),
              },
            ]}
          />
        </Section>
      ) : null}
    </div>
  );
}

function AdjustButtons({ party, kind, onDone }: { party: string; kind: string; onDone: () => void }) {
  return (
    <>
      {kind === "franchise" || kind === "distributor" ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            if (!window.confirm("Charge this year's licence fee to the wallet?")) return;
            if (await netApi.post("/wallets", { type: "licence_fee", party, reference: `licence-${new Date().getFullYear()}` })) onDone();
          }}
        >
          Licence fee
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        onClick={async () => {
          const amount = window.prompt("Top-up received, in rupees");
          if (!amount) return;
          const reference = window.prompt("Bank or gateway reference");
          if (!reference) return;
          if (await netApi.post("/wallets", { type: "top_up", party, amountPaise: Math.round(Number(amount) * 100), reference })) onDone();
        }}
      >
        Top-up
      </Button>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold">{value}</div>
    </div>
  );
}

interface Withdrawal {
  _id: string;
  partyName?: string;
  party: { kind: string; id: string };
  amountPaise: number;
  status: string;
  bank?: { accountName?: string; ifsc?: string; accountLast4?: string };
  utr?: string;
  note?: string;
  createdAt: string;
}

export function WithdrawalsPanel({ viewer }: { viewer: ViewerInfo }) {
  const [status, setStatus] = useState("");
  const { data, reload } = useNetworkData<{ withdrawals: Withdrawal[] }>("/withdrawals", { status });
  const [amount, setAmount] = useState("");
  const isPlatform = viewer.scope.level === "platform";
  const canRequest = !isPlatform && (viewer.scope.level === "vendor" || viewer.memberRole === "owner" || viewer.memberRole === "finance");

  const decide = async (w: Withdrawal, decision: "approve" | "pay" | "reject") => {
    const body: Record<string, unknown> = { decision };
    if (decision === "pay") {
      const utr = window.prompt(`Pay ${rupees(w.amountPaise)} to ${w.bank?.accountName} (${w.bank?.ifsc}, …${w.bank?.accountLast4}). Bank reference (UTR):`);
      if (!utr) return;
      body.utr = utr;
    }
    if (decision === "reject") {
      const note = window.prompt("Why is it rejected?");
      if (!note) return;
      body.note = note;
    }
    if (await netApi.post(`/withdrawals/${w._id}`, body)) await reload();
  };

  return (
    <div className="grid gap-4">
      {canRequest ? (
        <Section title="Request a withdrawal">
          <p className="mb-2 text-sm text-muted-foreground">Paid only to the bank account on your approved KYC. The platform owner approves every withdrawal.</p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Amount (₹)">
              <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className="w-40" />
            </Field>
            <Button
              onClick={async () => {
                if (await netApi.post("/withdrawals", { amountPaise: Math.round(Number(amount) * 100) })) {
                  setAmount("");
                  void reload();
                }
              }}
              disabled={!amount}
            >
              Request
            </Button>
          </div>
        </Section>
      ) : null}
      <Section
        title="Withdrawals"
        actions={
          <NativeSelect
            value={status}
            onChange={setStatus}
            options={[
              { value: "", label: "All" },
              { value: "requested", label: "Requested" },
              { value: "approved", label: "Approved" },
              { value: "paid", label: "Paid" },
              { value: "rejected", label: "Rejected" },
            ]}
          />
        }
      >
        <DataTable
          rows={data?.withdrawals}
          rowKey={(w) => w._id}
          columns={[
            { label: "Requested", render: (w) => shortDate(w.createdAt) },
            { label: "Wallet", render: (w) => `${w.partyName ?? w.party.id} (${w.party.kind})` },
            { label: "Amount", render: (w) => rupees(w.amountPaise), className: "text-right" },
            { label: "Bank", render: (w) => (w.bank ? `${w.bank.ifsc} …${w.bank.accountLast4}` : "—") },
            { label: "Status", render: (w) => <StatusBadge status={w.status} /> },
            { label: "UTR / note", render: (w) => w.utr || w.note || "" },
            {
              label: "",
              render: (w) =>
                isPlatform && (w.status === "requested" || w.status === "approved") ? (
                  <div className="flex gap-1">
                    {w.status === "requested" ? <Button size="sm" variant="outline" onClick={() => decide(w, "approve")}>Approve</Button> : null}
                    <Button size="sm" onClick={() => decide(w, "pay")}>Mark paid</Button>
                    <Button size="sm" variant="destructive" onClick={() => decide(w, "reject")}>Reject</Button>
                  </div>
                ) : null,
            },
          ]}
        />
      </Section>
    </div>
  );
}
