"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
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

interface Band {
  minQuantity: number;
  unitPricePaise: number;
}
interface Quote {
  supplierVendorId: string;
  bands: Band[];
  leadDays: number;
  samplePricePaise: number;
  notes?: string;
}
interface Rfq {
  _id: string;
  number: string;
  title: string;
  description?: string;
  quantity: number;
  status: string;
  techPackUrl?: string;
  photos: string[];
  createdAt: string;
  targetDate?: string;
  invitedSupplierIds: string[];
  quotes: Quote[];
  selectedSupplierId?: string | null;
  sample?: { status?: string; pricePaise?: number; chargePaise?: number; note?: string };
  po?: { number?: string; supplierVendorId?: string; unitPricePaise?: number; quantity?: number; totalPaise?: number; deliveryDate?: string; advancePaise?: number };
  milestones: { stage: string; done: boolean; at?: string; note?: string }[];
  qc?: { result?: string; note?: string };
  dispatch?: { courier?: string; awb?: string; at?: string };
  aiDraft?: { spec?: string };
  timeline: { at: string; event: string; note?: string }[];
}
interface Compared extends Quote {
  unitPricePaise: number | null;
  totalPaise: number | null;
  rank: number;
}

const QC_ITEMS = ["Measurements match the spec", "Fabric and colour match the sample", "Branding placed correctly", "Stitching clean, no loose threads", "Packed and labelled"];

export function RfqPanel({ viewer }: { viewer: ViewerInfo }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const { data, reload } = useNetworkData<{ rfqs: Rfq[]; conversion: { total: number; converted: number; dispatched: number; rateBp: number } }>(
    "/rfq",
    { status },
  );
  const isSupplier = viewer.scope.level === "vendor" && viewer.scope.vendorKind === "supplier";

  if (openId) return <RfqDetail id={openId} viewer={viewer} onBack={() => { setOpenId(null); void reload(); }} />;

  return (
    <div className="grid gap-4">
      {!isSupplier ? <CreateRfq onCreated={reload} /> : null}
      <Section
        title={isSupplier ? "Requests to quote" : "Manufacturing requests"}
        actions={
          <>
            {data?.conversion ? (
              <span className="text-xs text-muted-foreground">
                {data.conversion.converted} of {data.conversion.total} became purchase orders ({(data.conversion.rateBp / 100).toFixed(1)}%), {data.conversion.dispatched} dispatched
              </span>
            ) : null}
            <NativeSelect
              value={status}
              onChange={setStatus}
              options={[{ value: "", label: "Any status" }, ...["open", "quoted", "sample_requested", "po_issued", "in_production", "qc", "ready_to_dispatch", "dispatched", "cancelled"].map((s) => ({ value: s, label: s.replace(/_/g, " ") }))]}
            />
          </>
        }
      >
        <DataTable
          rows={data?.rfqs}
          rowKey={(r) => r._id}
          empty="No RFQs yet."
          columns={[
            { label: "Number", render: (r) => <button className="font-medium underline" onClick={() => setOpenId(r._id)}>{r.number}</button> },
            { label: "Item", render: (r) => r.title },
            { label: "Qty", render: (r) => r.quantity },
            { label: "Status", render: (r) => <StatusBadge status={r.status} /> },
            { label: "Quotes", render: (r) => r.quotes.length },
            { label: "PO", render: (r) => (r.po?.totalPaise ? rupees(r.po.totalPaise) : "—") },
            { label: "Raised", render: (r) => shortDate(r.createdAt) },
          ]}
        />
      </Section>
    </div>
  );
}

function CreateRfq({ onCreated }: { onCreated: () => void }) {
  const { data: supplierData } = useNetworkData<{ suppliers: { _id: string; storeName: string }[] }>("/rfq", { suppliers: "1" });
  const [form, setForm] = useState({ title: "", description: "", techPackUrl: "", photo: "", quantity: "100", targetDate: "", logo: true, labels: false, packaging: false });
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const submit = async () => {
    const ok = await netApi.post("/rfq", {
      title: form.title,
      description: form.description || undefined,
      techPackUrl: form.techPackUrl || undefined,
      photos: form.photo ? [form.photo] : [],
      quantity: Number(form.quantity),
      branding: { logo: form.logo, labels: form.labels, packaging: form.packaging },
      targetDate: form.targetDate || undefined,
      supplierIds: suppliers,
    });
    if (ok) {
      setForm((f) => ({ ...f, title: "", description: "", techPackUrl: "", photo: "" }));
      setSuppliers([]);
      onCreated();
    }
  };
  return (
    <Section title="Raise a manufacturing request">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="What to make"><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Cotton oversized tee, printed" /></Field>
        <Field label="Quantity"><Input type="number" min={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></Field>
        <Field label="Needed by"><Input type="date" value={form.targetDate} onChange={(e) => setForm({ ...form, targetDate: e.target.value })} /></Field>
        <Field label="Photo URL"><Input value={form.photo} onChange={(e) => setForm({ ...form, photo: e.target.value })} /></Field>
        <Field label="Tech pack URL"><Input value={form.techPackUrl} onChange={(e) => setForm({ ...form, techPackUrl: e.target.value })} /></Field>
        <Field label="Branding">
          <div className="flex gap-3 pt-2 text-sm">
            {(["logo", "labels", "packaging"] as const).map((k) => (
              <label key={k} className="flex items-center gap-1">
                <input type="checkbox" checked={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.checked })} /> {k}
              </label>
            ))}
          </div>
        </Field>
      </div>
      <Field label="Description">
        <Textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </Field>
      <Field label="Invite suppliers">
        <div className="flex flex-wrap gap-3 text-sm">
          {(supplierData?.suppliers ?? []).map((s) => (
            <label key={s._id} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={suppliers.includes(s._id)}
                onChange={(e) => setSuppliers((list) => (e.target.checked ? [...list, s._id] : list.filter((x) => x !== s._id)))}
              />
              {s.storeName}
            </label>
          ))}
          {supplierData && supplierData.suppliers.length === 0 ? <span className="text-muted-foreground">No suppliers in the network yet</span> : null}
        </div>
      </Field>
      <Button className="mt-3" onClick={submit} disabled={!form.title || Number(form.quantity) < 1}>Raise RFQ</Button>
    </Section>
  );
}

function RfqDetail({ id, viewer, onBack }: { id: string; viewer: ViewerInfo; onBack: () => void }) {
  const { data, reload } = useNetworkData<{ rfq: Rfq; supplierNames: Record<string, string>; comparison: Compared[]; canManage: boolean }>(`/rfq/${id}`);
  const [spec, setSpec] = useState<string | null>(null);
  const isSupplier = viewer.scope.level === "vendor" && viewer.scope.vendorKind === "supplier";
  const isPlatform = viewer.scope.level === "platform";
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const { rfq, supplierNames, comparison, canManage } = data;
  const name = (sid?: string | null) => (sid ? supplierNames[sid] ?? sid : "—");
  const act = async (body: Record<string, unknown>) => {
    const result = await netApi.post<{ ok?: boolean; text?: string }>(`/rfq/${id}`, body);
    if (result && body.action === "ai_draft" && result.ok && result.text) setSpec(result.text);
    await reload();
  };
  const manufacturer = isSupplier && rfq.po?.supplierVendorId === (viewer.scope.level === "vendor" ? viewer.scope.vendorId : "");

  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-3">
        <Button variant="outline" size="sm" onClick={onBack}>Back</Button>
        <h2 className="text-lg font-semibold">{rfq.number} · {rfq.title}</h2>
        <StatusBadge status={rfq.status} />
      </div>

      <Section title="Request">
        <div className="grid gap-2 text-sm md:grid-cols-3">
          <div>Quantity: <strong>{rfq.quantity}</strong></div>
          <div>Needed by: {shortDate(rfq.targetDate)}</div>
          <div>{rfq.techPackUrl ? <a className="underline" href={rfq.techPackUrl} target="_blank" rel="noreferrer">Tech pack</a> : "No tech pack"}</div>
        </div>
        {rfq.photos[0] ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={rfq.photos[0]} alt="" className="mt-2 h-32 w-auto rounded" />
        ) : null}
        {canManage && !isSupplier ? (
          <div className="mt-3 grid gap-2">
            <Textarea rows={8} value={spec ?? rfq.description ?? ""} onChange={(e) => setSpec(e.target.value)} />
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => act({ action: "ai_draft" })}>Draft the spec with AI</Button>
              <Button size="sm" disabled={spec === null} onClick={() => spec && act({ action: "save_spec", description: spec })}>Save specification</Button>
            </div>
            <p className="text-xs text-muted-foreground">The AI draft is only a suggestion. Suppliers see what you save.</p>
          </div>
        ) : (
          <p className="mt-2 whitespace-pre-wrap text-sm">{rfq.description}</p>
        )}
      </Section>

      {isSupplier && ["open", "quoted"].includes(rfq.status) ? <QuoteForm onSubmit={(q) => act({ action: "quote", ...q })} existing={rfq.quotes[0]} /> : null}

      {!isSupplier ? (
        <Section title={`Quotes for ${rfq.quantity} units`}>
          <DataTable
            rows={comparison}
            rowKey={(q) => q.supplierVendorId}
            empty="No quotes yet."
            columns={[
              { label: "Rank", render: (q) => q.rank },
              { label: "Supplier", render: (q) => name(q.supplierVendorId) },
              { label: "Unit price", render: (q) => (q.unitPricePaise ? rupees(q.unitPricePaise) : "—") },
              { label: "Total", render: (q) => (q.totalPaise ? rupees(q.totalPaise) : "—") },
              { label: "Bands", render: (q) => q.bands.map((b) => `${b.minQuantity}+ @ ${rupees(b.unitPricePaise)}`).join(" · ") },
              { label: "Lead", render: (q) => `${q.leadDays} days` },
              { label: "Sample", render: (q) => rupees(q.samplePricePaise) },
              {
                label: "",
                render: (q) =>
                  canManage && rfq.status === "quoted" ? (
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" onClick={() => act({ action: "request_sample", supplierVendorId: q.supplierVendorId })}>Ask for sample</Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          const date = window.prompt("Delivery date (YYYY-MM-DD)");
                          if (date) void act({ action: "issue_po", supplierVendorId: q.supplierVendorId, deliveryDate: date });
                        }}
                      >
                        Issue PO
                      </Button>
                    </div>
                  ) : null,
              },
            ]}
          />
        </Section>
      ) : null}

      {rfq.sample?.status ? (
        <Section title="Sample">
          <p className="text-sm">
            {name(rfq.selectedSupplierId)} · {rupees(rfq.sample.pricePaise)} · <StatusBadge status={rfq.sample.status} />
            {rfq.sample.chargePaise ? ` · charged ${rupees(rfq.sample.chargePaise)}` : ""}
          </p>
          {canManage && rfq.status === "sample_requested" ? (
            <div className="mt-2 flex gap-2">
              <Button size="sm" onClick={() => act({ action: "decide_sample", decision: "approved" })}>Approve sample</Button>
              <Button size="sm" variant="destructive" onClick={() => {
                const note = window.prompt("Why is the sample rejected? The sample price is charged to your wallet.");
                if (note) void act({ action: "decide_sample", decision: "rejected", note });
              }}>Reject sample</Button>
            </div>
          ) : null}
          {canManage && rfq.status === "sample_approved" ? (
            <Button size="sm" className="mt-2" onClick={() => {
              const date = window.prompt("Delivery date (YYYY-MM-DD)");
              if (date) void act({ action: "issue_po", deliveryDate: date });
            }}>Issue purchase order</Button>
          ) : null}
        </Section>
      ) : null}

      {rfq.po?.number ? (
        <Section title={`Purchase order ${rfq.po.number}`}>
          <p className="text-sm">
            {name(rfq.po.supplierVendorId)} · {rfq.po.quantity} × {rupees(rfq.po.unitPricePaise)} = <strong>{rupees(rfq.po.totalPaise)}</strong> · deliver by {shortDate(rfq.po.deliveryDate)} · advance {rfq.po.advancePaise ? rupees(rfq.po.advancePaise) : "not paid"}
          </p>
          {canManage && rfq.status === "po_issued" && !rfq.po.advancePaise ? (
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="outline" disabled={isPlatform} onClick={() => {
                const amount = window.prompt("Advance from your wallet, in rupees");
                if (amount) void act({ action: "advance", method: "wallet", amountPaise: Math.round(Number(amount) * 100) });
              }}>Pay advance from wallet</Button>
              {isPlatform ? (
                <Button size="sm" variant="outline" onClick={() => {
                  const amount = window.prompt("Advance received by gateway, in rupees");
                  const reference = amount ? window.prompt("Payment reference") : null;
                  if (amount && reference) void act({ action: "advance", method: "gateway", amountPaise: Math.round(Number(amount) * 100), reference });
                }}>Record gateway advance</Button>
              ) : null}
            </div>
          ) : null}
          <div className="mt-3 grid gap-1 text-sm">
            {rfq.milestones.map((m) => (
              <div key={m.stage} className="flex items-center gap-2">
                <span className={m.done ? "text-emerald-600" : "text-muted-foreground"}>{m.done ? "✓" : "○"}</span>
                <span className="w-24 capitalize">{m.stage}</span>
                <span className="text-xs text-muted-foreground">{m.at ? shortDate(m.at) : ""} {m.note ?? ""}</span>
                {(manufacturer || isPlatform) && !m.done && m.stage !== "qc" &&
                (m.stage === "packing" ? rfq.status === "ready_to_dispatch" : ["po_issued", "in_production"].includes(rfq.status)) ? (
                  <Button size="sm" variant="ghost" onClick={() => act({ action: "milestone", stage: m.stage })}>Mark done</Button>
                ) : null}
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {canManage && rfq.status === "qc" ? <QcForm onSubmit={(qc) => act({ action: "qc", ...qc })} /> : null}

      {(manufacturer || isPlatform) && rfq.status === "ready_to_dispatch" ? (
        <Section title="Dispatch">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => {
              const ask = (q: string, d = "") => window.prompt(q, d)?.trim() ?? "";
              const name = ask("Deliver to (name)");
              const line1 = name ? ask("Address line") : "";
              const city = line1 ? ask("City") : "";
              const state = city ? ask("State") : "";
              const pincode = state ? ask("Pincode") : "";
              const phone = pincode ? ask("Phone") : "";
              const kg = pincode ? Number(ask("Total weight in kg", "5")) : 0;
              if (name && line1 && city && state && pincode && kg > 0) {
                void act({ action: "dispatch_book", name, line1, city, state, pincode, phone: phone || undefined, weightGrams: Math.round(kg * 1000) });
              }
            }}>Book with courier</Button>
            <Button size="sm" variant="outline" onClick={() => {
              const courier = window.prompt("Courier", "Shiprocket");
              const awb = courier ? window.prompt("AWB number") : null;
              if (courier && awb) void act({ action: "dispatch", courier, awb });
            }}>Record a dispatch booked elsewhere</Button>
          </div>
        </Section>
      ) : null}
      {rfq.dispatch?.awb ? <p className="text-sm">Dispatched by {rfq.dispatch.courier}, AWB {rfq.dispatch.awb}, on {shortDate(rfq.dispatch.at)}</p> : null}

      <Section title="Timeline">
        <ul className="grid gap-1 text-sm">
          {[...rfq.timeline].reverse().map((t, i) => (
            <li key={i}><span className="text-muted-foreground">{shortDate(t.at)}</span> · {t.event.replace(/_/g, " ")} {t.note ? `· ${t.note}` : ""}</li>
          ))}
        </ul>
        {canManage && !["dispatched", "cancelled", "in_production", "ready_to_dispatch"].includes(rfq.status) ? (
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => {
            const reason = window.prompt("Why cancel this RFQ?");
            if (reason) void act({ action: "cancel", reason });
          }}>Cancel RFQ</Button>
        ) : null}
      </Section>
    </div>
  );
}

function QuoteForm({ onSubmit, existing }: { onSubmit: (q: { bands: Band[]; leadDays: number; samplePricePaise: number; notes?: string }) => void; existing?: Quote }) {
  const [rows, setRows] = useState(
    existing?.bands.map((b) => ({ min: String(b.minQuantity), price: String(b.unitPricePaise / 100) })) ?? [
      { min: "1", price: "" },
      { min: "100", price: "" },
      { min: "500", price: "" },
    ],
  );
  const [leadDays, setLeadDays] = useState(String(existing?.leadDays ?? 21));
  const [sample, setSample] = useState(String((existing?.samplePricePaise ?? 0) / 100));
  const [notes, setNotes] = useState(existing?.notes ?? "");
  return (
    <Section title={existing ? "Your quote (send again to replace it)" : "Send your quote"}>
      <div className="grid gap-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2 text-sm">
            <Input className="w-28" type="number" value={r.min} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, min: e.target.value } : x)))} />
            <span>units and up at ₹</span>
            <Input className="w-32" type="number" value={r.price} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} />
            <span>each</span>
          </div>
        ))}
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Lead time (days)"><Input type="number" value={leadDays} onChange={(e) => setLeadDays(e.target.value)} /></Field>
          <Field label="Sample price (₹)"><Input type="number" value={sample} onChange={(e) => setSample(e.target.value)} /></Field>
          <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
        <Button
          onClick={() =>
            onSubmit({
              bands: rows.filter((r) => r.price).map((r) => ({ minQuantity: Number(r.min), unitPricePaise: Math.round(Number(r.price) * 100) })),
              leadDays: Number(leadDays),
              samplePricePaise: Math.round(Number(sample) * 100),
              notes: notes || undefined,
            })
          }
        >
          Send quote
        </Button>
      </div>
    </Section>
  );
}

function QcForm({ onSubmit }: { onSubmit: (qc: { result: "pass" | "fail" | "rework"; checklist: { item: string; ok: boolean }[]; note?: string }) => void }) {
  const [checks, setChecks] = useState(QC_ITEMS.map((item) => ({ item, ok: false })));
  const [note, setNote] = useState("");
  return (
    <Section title="Quality check">
      <div className="grid gap-1 text-sm">
        {checks.map((c, i) => (
          <label key={c.item} className="flex items-center gap-2">
            <input type="checkbox" checked={c.ok} onChange={(e) => setChecks(checks.map((x, j) => (j === i ? { ...x, ok: e.target.checked } : x)))} />
            {c.item}
          </label>
        ))}
        <Input className="mt-2" placeholder="Notes" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="mt-2 flex gap-2">
          <Button size="sm" disabled={checks.some((c) => !c.ok)} onClick={() => onSubmit({ result: "pass", checklist: checks, note })}>Pass</Button>
          <Button size="sm" variant="outline" onClick={() => onSubmit({ result: "rework", checklist: checks, note })}>Rework</Button>
          <Button size="sm" variant="destructive" onClick={() => onSubmit({ result: "fail", checklist: checks, note })}>Fail</Button>
        </div>
      </div>
    </Section>
  );
}
