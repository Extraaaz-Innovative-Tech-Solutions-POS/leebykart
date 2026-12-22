"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { DataTable, Field, NativeSelect, Section, StatusBadge, netApi, rupees, shortDate, useNetworkData } from "@/components/extraaaz/network-ui";
import type { ViewerInfo } from "@/components/extraaaz/network-console";

const download = (url: string) => window.open(url, "_blank");

interface Shipment {
  _id: string;
  supplierVendorId: string;
  locationId?: string;
  pickupPincode?: string;
  lineIndexes: number[];
  weightGrams?: number;
  carrier?: string;
  awb?: string;
  labelUrl?: string;
  trackingUrl?: string;
  status: string;
  codPaise?: number;
  remittedPaise?: number;
  restockedAt?: string;
  lastError?: string;
  events?: { at: string; status: string; location?: string; raw?: string }[];
}

interface OrderRow {
  _id: string;
  number: string;
  source: string;
  externalNumber?: string;
  status: string;
  payment: "prepaid" | "cod";
  totalPaise: number;
  createdAt: string;
  exception?: string | null;
  rtoScore?: number;
  rtoReasons?: string[];
  customer?: { name?: string; phone?: string; address?: { city?: string; state?: string; pincode?: string } };
  lines: { title: string; quantity: number; unitPricePaise: number; supplierVendorId: string; locationId?: string | null }[];
  shipments?: Shipment[];
  ndr?: { _id: string; at: string; reason?: string; attempt: number; action: string; note?: string }[];
  timeline?: { at: string; type: string; message: string }[];
}

interface Quote {
  options: { provider: string; serviceName: string; amountRupees: number; estimatedDays?: number; deliveryRate?: number | null; quote: { rateId: string } }[];
  pick: { quote: { rateId: string } } | null;
  band: string;
  errors: { provider: string; error: string }[];
}

const STATUSES = ["", "received", "allocated", "shipped", "delivered", "ndr", "rto_in_transit", "rto_delivered", "cancelled", "refunded"];

function RiskBadge({ score }: { score?: number }) {
  if (score == null) return <span className="text-muted-foreground">—</span>;
  const tone = score >= 60 ? "destructive" : score >= 35 ? "secondary" : "outline";
  return <Badge variant={tone}>{score}</Badge>;
}

export function OrdersPanel({ viewer }: { viewer: ViewerInfo }) {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [exception, setException] = useState(false);
  const { data, reload } = useNetworkData<{ orders: OrderRow[] }>("/orders", {
    status: status || undefined,
    search: search || undefined,
    exception: exception ? "1" : undefined,
  });
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="grid gap-4">
      <Section
        title="Network orders"
        actions={
          <>
            <Input className="h-9 w-48" placeholder="Order, AWB or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
            <NativeSelect value={status} onChange={setStatus} options={STATUSES.map((s) => ({ value: s, label: s ? s.replace(/_/g, " ") : "Any status" }))} />
            <Button size="sm" variant={exception ? "default" : "outline"} onClick={() => setException((v) => !v)}>
              Exceptions
            </Button>
          </>
        }
      >
        <DataTable
          rows={data?.orders}
          rowKey={(o) => o._id}
          empty="No network orders yet."
          columns={[
            {
              label: "Order",
              render: (o) => (
                <button className="text-left" onClick={() => setOpen(open === o._id ? null : o._id)}>
                  <div className="font-medium underline-offset-2 hover:underline">{o.number}</div>
                  <div className="text-xs text-muted-foreground">
                    {o.source}
                    {o.externalNumber ? ` #${o.externalNumber}` : ""} · {shortDate(o.createdAt)}
                  </div>
                </button>
              ),
            },
            { label: "Customer", render: (o) => <div className="text-sm">{o.customer?.name}<div className="text-xs text-muted-foreground">{o.customer?.address?.city} {o.customer?.address?.pincode}</div></div> },
            { label: "Total", render: (o) => <div>{rupees(o.totalPaise)}<div className="text-xs uppercase text-muted-foreground">{o.payment}</div></div> },
            { label: "RTO risk", render: (o) => <RiskBadge score={o.rtoScore} /> },
            { label: "Status", render: (o) => <div className="grid gap-1"><StatusBadge status={o.status} />{o.exception ? <span className="text-xs text-destructive">{o.exception}</span> : null}</div> },
          ]}
        />
      </Section>
      {open ? <OrderDetail id={open} viewer={viewer} onChanged={reload} /> : null}
    </div>
  );
}

function OrderDetail({ id, viewer, onChanged }: { id: string; viewer: ViewerInfo; onChanged: () => void }) {
  const { data, reload } = useNetworkData<{ order: OrderRow }>(`/orders/${id}`);
  const [quote, setQuote] = useState<{ shipmentId: string; data: Quote } | null>(null);
  const [rateId, setRateId] = useState("");
  const order = data?.order;
  const isPlatform = viewer.scope.level === "platform";
  const isSupplier = viewer.scope.level === "vendor" && viewer.scope.vendorKind === "supplier";

  const act = async (body: Record<string, unknown>, success?: string) => {
    const result = await netApi.post(`/orders/${id}`, body, success);
    if (result) {
      void reload();
      onChanged();
    }
    return result;
  };

  const loadQuote = async (shipmentId: string) => {
    try {
      const result = await netApi.get<{ quote: Quote }>(`/orders/${id}`, { quote: shipmentId });
      setQuote({ shipmentId, data: result.quote });
      setRateId(result.quote.pick?.quote.rateId ?? "");
    } catch {
      setQuote(null);
    }
  };

  if (!order) return <Section title="Order">Loading…</Section>;
  return (
    <Section
      title={`Order ${order.number}`}
      actions={
        <>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/extraaaz/invoices/${order._id}`} target="_blank" rel="noreferrer">
              Tax invoice
            </a>
          </Button>
          {!isSupplier && !["delivered", "cancelled", "refunded", "rto_delivered"].includes(order.status) ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const reason = window.prompt("Why is this order cancelled?");
                if (reason) void act({ action: "cancel", reason });
              }}
            >
              Cancel order
            </Button>
          ) : null}
          {order.exception && isPlatform ? (
            <Button size="sm" onClick={() => void act({ action: "clear_exception", note: window.prompt("Note for the timeline") ?? "" })}>
              Clear exception
            </Button>
          ) : null}
          {!isSupplier ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const value = window.prompt("RTO score (0–100)", String(order.rtoScore ?? 0));
                if (value != null && value !== "") void act({ action: "rto_score", score: Number(value), note: window.prompt("Why?") ?? "" });
              }}
            >
              Override RTO score
            </Button>
          ) : null}
        </>
      }
    >
      <div className="grid gap-4 text-sm">
        {order.rtoReasons?.length ? (
          <p className="text-muted-foreground">
            RTO risk {order.rtoScore}: {order.rtoReasons.join("; ")}
          </p>
        ) : null}
        {!isSupplier ? <RtoAdvice orderId={order._id} /> : null}
        <DataTable
          rows={order.lines}
          rowKey={(_, i) => String(i)}
          columns={[
            { label: "Item", render: (l) => l.title },
            { label: "Qty", render: (l) => l.quantity },
            { label: "Price", render: (l) => rupees(l.unitPricePaise) },
            { label: "Warehouse", render: (l) => l.locationId ?? "—" },
          ]}
        />
        <h4 className="font-medium">Shipments</h4>
        <DataTable
          rows={order.shipments ?? []}
          rowKey={(s) => s._id}
          empty="Not allocated yet."
          columns={[
            { label: "From", render: (s) => <div>{s.pickupPincode ?? "—"}<div className="text-xs text-muted-foreground">{(s.weightGrams ?? 0) / 1000} kg · lines {s.lineIndexes.map((i) => i + 1).join(", ")}</div></div> },
            {
              label: "Courier",
              render: (s) =>
                s.awb ? (
                  <div>
                    {s.carrier} · {s.trackingUrl ? <a className="underline" href={s.trackingUrl} target="_blank" rel="noreferrer">{s.awb}</a> : s.awb}
                    {s.labelUrl ? <div><a className="text-xs underline" href={s.labelUrl} target="_blank" rel="noreferrer">Label</a></div> : null}
                  </div>
                ) : (
                  <span className="text-muted-foreground">{s.lastError ? <span className="text-destructive">{s.lastError}</span> : "Not booked"}</span>
                ),
            },
            { label: "COD", render: (s) => (s.codPaise ? `${rupees(s.codPaise)} (remitted ${rupees(s.remittedPaise)})` : "—") },
            { label: "Status", render: (s) => <StatusBadge status={s.status} /> },
            {
              label: "",
              render: (s) => (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" asChild>
                    <a href={`/api/extraaaz/orders/${order._id}/slip?shipment=${s._id}`} target="_blank" rel="noreferrer">
                      Slip
                    </a>
                  </Button>
                  {!s.awb && s.status === "pending" && !order.exception ? (
                    <Button size="sm" variant="outline" onClick={() => void loadQuote(s._id)}>
                      Route &amp; ship
                    </Button>
                  ) : null}
                  {s.awb && s.status === "rto_in_transit" && !s.restockedAt && (isSupplier || isPlatform || viewer.scope.level === "organisation") ? (
                    <Button size="sm" variant="outline" onClick={() => void act({ action: "receive_rto", shipmentId: s._id })}>
                      Receive return
                    </Button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
        {quote ? (
          <div className="grid gap-2 rounded-md border p-3">
            <div className="font-medium">Courier for this parcel (risk band: {quote.data.band})</div>
            {quote.data.options.length === 0 ? (
              <p className="text-muted-foreground">No courier quoted this lane. {quote.data.errors.map((e) => `${e.provider}: ${e.error}`).join(" · ")}</p>
            ) : (
              <>
                <NativeSelect
                  value={rateId}
                  onChange={setRateId}
                  options={quote.data.options.map((o) => ({
                    value: o.quote.rateId,
                    label: `${o.serviceName} — ₹${o.amountRupees.toFixed(2)}${o.estimatedDays ? `, ${o.estimatedDays}d` : ""}${o.deliveryRate != null ? `, ${Math.round(o.deliveryRate * 100)}% delivered here` : ""}${quote.data.pick?.quote.rateId === o.quote.rateId ? " (recommended)" : ""}`,
                  }))}
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={async () => {
                      if (await act({ action: "ship", shipmentId: quote.shipmentId, rateId: rateId || undefined }, "Parcel booked")) setQuote(null);
                    }}
                  >
                    Book
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setQuote(null)}>
                    Close
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : null}
        <h4 className="font-medium">Timeline</h4>
        <ol className="grid gap-1">
          {[...(order.timeline ?? [])].reverse().map((t, i) => (
            <li key={i} className="flex gap-3">
              <span className="w-28 shrink-0 text-xs text-muted-foreground">{shortDate(t.at)}</span>
              <span>
                <span className="font-medium">{t.type.replace(/_/g, " ")}</span> — {t.message}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </Section>
  );
}

export function NdrPanel({ viewer }: { viewer: ViewerInfo }) {
  const { data, reload } = useNetworkData<{ orders: OrderRow[] }>("/ndr");
  const { data: report } = useNetworkData<{ rows: { carrier: string; pincode: string; shipped: number; delivered: number; rto: number; rtoRate: number }[] }>("/ndr", { report: "rto" });
  const canEscalate = viewer.scope.level !== "platform";

  const work = async (id: string, ndrAction: string) => {
    const note = window.prompt("Note for the timeline (optional)") ?? undefined;
    if (await netApi.post(`/orders/${id}`, { action: "ndr", ndrAction, note }, "NDR updated")) void reload();
  };

  return (
    <div className="grid gap-4">
      <Section title="NDR queue">
        <DataTable
          rows={data?.orders}
          rowKey={(o) => o._id}
          empty="No undelivered orders waiting."
          columns={[
            { label: "Order", render: (o) => <div className="font-medium">{o.number}<div className="text-xs text-muted-foreground">{o.shipments?.find((s) => s.awb)?.carrier} {o.shipments?.find((s) => s.awb)?.awb}</div></div> },
            { label: "Customer", render: (o) => <div>{o.customer?.name}<div className="text-xs text-muted-foreground">{o.customer?.phone}</div></div> },
            {
              label: "Reason",
              render: (o) => {
                const last = o.ndr?.[o.ndr.length - 1];
                return last ? <div>{last.reason}<div className="text-xs text-muted-foreground">Attempt {last.attempt} · {last.action}</div></div> : "—";
              },
            },
            { label: "Value", render: (o) => <div>{rupees(o.totalPaise)}<div className="text-xs uppercase text-muted-foreground">{o.payment}</div></div> },
            {
              label: "",
              render: (o) => (
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="outline" onClick={() => void work(o._id, "reattempt")}>Reattempt</Button>
                  <Button size="sm" variant="outline" onClick={() => void work(o._id, "contacted")}>Contacted</Button>
                  {canEscalate ? <Button size="sm" variant="outline" onClick={() => void work(o._id, "escalated")}>Escalate</Button> : null}
                  <Button size="sm" variant="ghost" onClick={() => void work(o._id, "rto")}>Let it return</Button>
                </div>
              ),
            },
          ]}
        />
      </Section>
      <Section
        title="RTO rate by courier and pincode"
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => download("/api/extraaaz/ndr?report=rto&format=csv")}>CSV</Button>
            <Button size="sm" variant="outline" onClick={() => download("/api/extraaaz/ndr?report=rto&format=xls")}>Excel</Button>
          </>
        }
      >
        <DataTable
          rows={report?.rows}
          rowKey={(r) => `${r.carrier}:${r.pincode}`}
          empty="No shipments yet."
          columns={[
            { label: "Courier", render: (r) => r.carrier },
            { label: "Pincode", render: (r) => r.pincode },
            { label: "Shipped", render: (r) => r.shipped },
            { label: "Delivered", render: (r) => r.delivered },
            { label: "RTO", render: (r) => r.rto },
            { label: "RTO rate", render: (r) => `${(r.rtoRate * 100).toFixed(1)}%` },
          ]}
        />
      </Section>
    </div>
  );
}

export function RemittancePanel({ viewer }: { viewer: ViewerInfo }) {
  const { data, reload } = useNetworkData<{
    rows: { orderId: string; number: string; awb: string; carrier: string; deliveredAt: string; openPaise: number; bucket: string }[];
    buckets: Record<string, number>;
  }>("/remittance");
  const [csv, setCsv] = useState("");
  const isPlatform = viewer.scope.level === "platform";

  const submit = async () => {
    const rows = csv
      .split(/\r?\n/)
      .map((line) => line.split(",").map((c) => c.trim()))
      .filter((c) => c.length >= 3 && c[0] && !/^awb$/i.test(c[0]))
      .map(([awb, amount, reference]) => ({ awb: awb!, amountPaise: Math.round(Number(amount) * 100), reference: reference! }));
    if (rows.length === 0) return;
    if (await netApi.post("/remittance", { rows })) {
      setCsv("");
      void reload();
    }
  };

  return (
    <div className="grid gap-4">
      <Section
        title="COD owed by couriers"
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => download("/api/extraaaz/remittance?format=csv")}>CSV</Button>
            <Button size="sm" variant="outline" onClick={() => download("/api/extraaaz/remittance?format=xls")}>Excel</Button>
          </>
        }
      >
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Object.entries(data?.buckets ?? { "0-7": 0, "8-15": 0, "16-30": 0, "30+": 0 }).map(([bucket, paise]) => (
            <div key={bucket} className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">{bucket} days</div>
              <div className="text-lg font-semibold">{rupees(paise)}</div>
            </div>
          ))}
        </div>
        <DataTable
          rows={data?.rows}
          rowKey={(r) => `${r.orderId}:${r.awb}`}
          empty="Every delivered COD parcel has been remitted."
          columns={[
            { label: "Order", render: (r) => r.number },
            { label: "AWB", render: (r) => `${r.carrier} ${r.awb}` },
            { label: "Delivered", render: (r) => shortDate(r.deliveredAt) },
            { label: "Open", render: (r) => rupees(r.openPaise) },
            { label: "Age", render: (r) => <StatusBadge status={r.bucket === "30+" ? "failed" : r.bucket} /> },
          ]}
        />
      </Section>
      {isPlatform ? (
        <Section title="Record a courier remittance">
          <Field label="One parcel per line: AWB, amount in rupees, remittance reference" hint="Paste straight from the courier's remittance file.">
            <textarea className="min-h-32 rounded-md border border-input bg-background p-2 font-mono text-sm" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={"1234567890,1499.00,UTR123456\n…"} />
          </Field>
          <div className="mt-2">
            <Button size="sm" onClick={() => void submit()} disabled={!csv.trim()}>
              Record
            </Button>
          </div>
        </Section>
      ) : null}
    </div>
  );
}

interface DisputeRow {
  _id: string;
  orderNumber?: string;
  awb?: string;
  kind: string;
  status: string;
  amountPaise: number;
  owner?: string | null;
  notes: { at: string; by?: string; text: string }[];
  outcome?: string;
  createdAt: string;
}

function RtoAdvice({ orderId }: { orderId: string }) {
  const [advice, setAdvice] = useState<{ score: number; reasons: string[]; explanation: string | null; aiMessage: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    setBusy(true);
    const result = await netApi.post<typeof advice>("/ai", { tool: "rto", orderId, explain: true }, "RTO advice ready");
    setBusy(false);
    if (result) setAdvice(result);
  };
  return (
    <div className="rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">RTO advice</span>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void ask()}>
          {busy ? "Asking…" : advice ? "Ask again" : "Explain the risk"}
        </Button>
      </div>
      {advice ? (
        <div className="mt-2 grid gap-1 text-muted-foreground">
          <div>Score {advice.score}: {advice.reasons.join("; ") || "no risk signals"}</div>
          {advice.explanation ? <div className="whitespace-pre-wrap text-foreground">{advice.explanation}</div> : null}
          {advice.aiMessage ? <div className="text-xs">{advice.aiMessage}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

export function DisputesPanel({ viewer }: { viewer: ViewerInfo }) {
  const { data, reload } = useNetworkData<{ disputes: DisputeRow[] }>("/disputes");
  const [orderId, setOrderId] = useState("");
  const [kind, setKind] = useState("weight");
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const canDecide = viewer.scope.level !== "vendor";

  const open = async () => {
    const result = await netApi.post("/disputes", { action: "open", orderId: orderId.trim(), kind, note, amountPaise: amount ? Math.round(Number(amount) * 100) : undefined }, "Dispute opened");
    if (result) {
      setOrderId("");
      setNote("");
      setAmount("");
      void reload();
    }
  };
  const update = async (id: string, body: Record<string, unknown>) => {
    if (await netApi.post("/disputes", { action: "update", id, ...body })) void reload();
  };

  return (
    <div className="grid gap-4">
      <Section title="Open a dispute">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Network order ID"><Input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="Order _id" /></Field>
          <Field label="Kind">
            <NativeSelect value={kind} onChange={setKind} options={["weight", "cod_short", "damaged", "lost", "wrong_item", "other"].map((k) => ({ value: k, label: k.replace(/_/g, " ") }))} />
          </Field>
          <Field label="Amount in question (₹)"><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="What happened"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <div className="mt-2"><Button size="sm" onClick={() => void open()} disabled={!orderId || note.length < 3}>Open</Button></div>
      </Section>
      <Section title="Disputes">
        <DataTable
          rows={data?.disputes}
          rowKey={(d) => d._id}
          empty="No disputes."
          columns={[
            { label: "Order", render: (d) => <div>{d.orderNumber}<div className="text-xs text-muted-foreground">{d.awb}</div></div> },
            { label: "Kind", render: (d) => d.kind.replace(/_/g, " ") },
            { label: "Amount", render: (d) => rupees(d.amountPaise) },
            { label: "Notes", render: (d) => <div className="max-w-sm text-xs">{d.notes.map((n, i) => <div key={i}>{shortDate(n.at)}: {n.text}</div>)}{d.outcome ? <div className="font-medium">Outcome: {d.outcome}</div> : null}</div> },
            { label: "Owner", render: (d) => (d.owner ? "Assigned" : "—") },
            { label: "Status", render: (d) => <StatusBadge status={d.status} /> },
            {
              label: "",
              render: (d) =>
                d.status === "resolved" || d.status === "rejected" ? null : (
                  <div className="flex flex-wrap gap-1">
                    <Button size="sm" variant="outline" onClick={() => { const n = window.prompt("Note"); if (n) void update(d._id, { note: n }); }}>Note</Button>
                    {canDecide ? <Button size="sm" variant="outline" onClick={() => void update(d._id, { takeOwnership: true, status: "investigating" })}>Take</Button> : null}
                    {canDecide ? <Button size="sm" variant="outline" onClick={() => { const o = window.prompt("Outcome"); if (o) void update(d._id, { status: "resolved", outcome: o }); }}>Resolve</Button> : null}
                    {canDecide ? <Button size="sm" variant="ghost" onClick={() => { const o = window.prompt("Why rejected?"); if (o) void update(d._id, { status: "rejected", outcome: o }); }}>Reject</Button> : null}
                  </div>
                ),
            },
          ]}
        />
      </Section>
    </div>
  );
}
