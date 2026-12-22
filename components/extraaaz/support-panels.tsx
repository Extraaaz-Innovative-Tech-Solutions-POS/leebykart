"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { DataTable, Field, NativeSelect, Section, StatusBadge, netApi, rupees, shortDate, useNetworkData } from "@/components/extraaaz/network-ui";
import { profitText, type PriceAdvice } from "@/components/extraaaz/catalogue-panels";
import type { ViewerInfo } from "@/components/extraaaz/network-console";

interface TicketRow {
  _id: string;
  number: string;
  subject: string;
  category: string;
  status: string;
  requesterVendorId?: string;
  requesterOrganisationId?: string;
  assignedTo: string | null;
  networkOrderId?: string;
  messages: { at: string; by: string; text: string; internal?: boolean }[];
  hops: { at: string; from?: string; to: string; note?: string }[];
  updatedAt: string;
}

const CATEGORIES = ["order", "payment", "listing", "store", "account", "other"];

export function TicketsPanel({ viewer }: { viewer: ViewerInfo }) {
  const [status, setStatus] = useState("");
  const { data, reload } = useNetworkData<{ tickets: TicketRow[] }>("/tickets", { status });
  const [selected, setSelected] = useState<string | null>(null);
  const ticket = data?.tickets.find((t) => t._id === selected) ?? null;
  const canOpen = viewer.scope.level !== "platform";

  return (
    <div className="grid gap-4">
      {canOpen ? <OpenTicket onDone={reload} /> : null}
      <Section
        title="Tickets"
        actions={
          <NativeSelect
            value={status}
            onChange={setStatus}
            options={[{ value: "", label: "All" }, ...["open", "waiting", "resolved", "closed"].map((s) => ({ value: s, label: s }))]}
          />
        }
      >
        <DataTable
          rows={data?.tickets}
          rowKey={(t) => t._id}
          empty="No tickets."
          columns={[
            {
              label: "Ticket",
              render: (t) => (
                <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => setSelected(t._id)}>
                  <div className="font-medium">{t.number}</div>
                  <div className="text-xs text-muted-foreground">{t.subject}</div>
                </button>
              ),
            },
            { label: "Category", render: (t) => t.category },
            { label: "With", render: (t) => (t.assignedTo ? holderLabel(viewer, t.assignedTo) : "Platform") },
            { label: "Updated", render: (t) => shortDate(t.updatedAt) },
            { label: "Status", render: (t) => <StatusBadge status={t.status} /> },
          ]}
        />
      </Section>
      {ticket ? <TicketDetail viewer={viewer} ticket={ticket} onChanged={reload} /> : null}
    </div>
  );
}

function holderLabel(viewer: ViewerInfo, organisationId: string) {
  if (viewer.scope.level === "organisation" && viewer.scope.organisationId === organisationId) return "You";
  return "Your branch";
}

function OpenTicket({ onDone }: { onDone: () => void }) {
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("order");
  const [orderId, setOrderId] = useState("");
  const [message, setMessage] = useState("");
  const open = async () => {
    const result = await netApi.post(
      "/tickets",
      { action: "open", subject, category, message, networkOrderId: orderId.trim() || undefined },
      "Ticket opened",
    );
    if (result) {
      setSubject("");
      setMessage("");
      setOrderId("");
      onDone();
    }
  };
  return (
    <Section title="Ask for help">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
        <Field label="About">
          <NativeSelect value={category} onChange={setCategory} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
        </Field>
        <Field label="Network order ID (optional)"><Input value={orderId} onChange={(e) => setOrderId(e.target.value)} /></Field>
      </div>
      <div className="mt-3 grid gap-2">
        <Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What do you need?" />
        <div>
          <Button size="sm" disabled={subject.trim().length < 3 || message.trim().length < 3} onClick={() => void open()}>
            Open ticket
          </Button>
        </div>
      </div>
    </Section>
  );
}

function TicketDetail({ viewer, ticket, onChanged }: { viewer: ViewerInfo; ticket: TicketRow; onChanged: () => void }) {
  const [text, setText] = useState("");
  const [internal, setInternal] = useState(false);
  const scope = viewer.scope;
  const holds = scope.level === "platform" || (scope.level === "organisation" && ticket.assignedTo === scope.organisationId);
  const requester =
    scope.level === "vendor" || (scope.level === "organisation" && scope.organisationId === ticket.requesterOrganisationId);
  const act = async (body: Record<string, unknown>, success?: string) => {
    if (await netApi.post("/tickets", { id: ticket._id, ...body }, success)) onChanged();
  };

  return (
    <Section
      title={`${ticket.number}: ${ticket.subject}`}
      actions={
        <>
          {holds && ticket.assignedTo !== null ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const note = window.prompt("Why does this need the next level up?");
                if (note && note.trim().length >= 3) void act({ action: "escalate", note });
              }}
            >
              Escalate
            </Button>
          ) : null}
          {(holds || requester) && ticket.status !== "resolved" && ticket.status !== "closed" ? (
            <Button size="sm" variant="outline" onClick={() => void act({ action: "status", status: "resolved" })}>
              Resolve
            </Button>
          ) : null}
          {(holds || requester) && ticket.status !== "closed" ? (
            <Button size="sm" variant="ghost" onClick={() => void act({ action: "status", status: "closed" })}>
              Close
            </Button>
          ) : null}
        </>
      }
    >
      <div className="grid gap-3 text-sm">
        <div className="grid gap-2">
          {ticket.messages.map((m, i) => (
            <div key={i} className={`rounded-md border p-2 ${m.internal ? "border-dashed bg-muted/40" : ""}`}>
              <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                {shortDate(m.at)}
                {m.internal ? <Badge variant="outline">internal note</Badge> : null}
              </div>
              <div className="whitespace-pre-wrap">{m.text}</div>
            </div>
          ))}
        </div>
        {ticket.status !== "closed" ? (
          <div className="grid gap-2">
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply" />
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                disabled={!text.trim()}
                onClick={async () => {
                  await act({ action: "reply", text, internal }, internal ? "Note added" : "Reply sent");
                  setText("");
                }}
              >
                {internal ? "Add note" : "Send reply"}
              </Button>
              {scope.level !== "vendor" ? (
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note (the seller does not see it)
                </label>
              ) : null}
            </div>
          </div>
        ) : null}
        {ticket.hops.length ? (
          <div className="text-xs text-muted-foreground">
            <div className="font-medium text-foreground">Route</div>
            {ticket.hops.map((h, i) => (
              <div key={i}>
                {shortDate(h.at)}: {h.to === "platform" ? "to the platform" : "to a branch"}
                {h.note ? ` — ${h.note}` : ""}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </Section>
  );
}

interface Allowance {
  used: number;
  cap: number;
  remaining: number;
  available: boolean;
}

export function AssistantPanel({ viewer }: { viewer: ViewerInfo }) {
  const { data: allowance, reload } = useNetworkData<Allowance>("/ai");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ answer: string; fromAi: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const isSeller = viewer.scope.level === "vendor" && viewer.scope.vendorKind === "seller";

  const ask = async () => {
    setBusy(true);
    const result = await netApi.post<{ answer: string; fromAi: boolean }>("/ai", { tool: "help", question }, "Answered");
    setBusy(false);
    if (result) {
      setAnswer(result);
      void reload();
    }
  };

  return (
    <div className="grid gap-4">
      <Section
        title="Ask the assistant"
        actions={
          allowance ? (
            <span className="text-xs text-muted-foreground">
              {allowance.available ? `${allowance.remaining} of ${allowance.cap} AI answers left this month` : "AI is off; answers come from the help page"}
            </span>
          ) : null
        }
      >
        <div className="grid gap-2">
          <Textarea
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. Why hasn't my order EXZ-001234 shipped? When can I withdraw?"
          />
          <div>
            <Button size="sm" disabled={busy || question.trim().length < 3} onClick={() => void ask()}>
              {busy ? "Thinking…" : "Ask"}
            </Button>
          </div>
          {answer ? (
            <div className="rounded-md border p-3 text-sm">
              <div className="whitespace-pre-wrap">{answer.answer}</div>
              <div className="mt-2 text-xs text-muted-foreground">
                {answer.fromAi ? "Suggested by AI from your orders and the help page. It cannot take actions; open a ticket if you need a person." : null}
              </div>
            </div>
          ) : null}
        </div>
      </Section>
      {isSeller ? <ListingCopy /> : null}
    </div>
  );
}

interface CatalogueOption {
  _id: string;
  name: string;
  floorPaise: number;
  ceilingPaise: number | null;
  image: string | null;
  supplierName: string;
  listing?: { pricePaise: number; status: string; storefront: boolean } | null;
}

function ListingCopy() {
  const { data } = useNetworkData<{ items: CatalogueOption[] }>("/catalogue");
  const [itemId, setItemId] = useState("");
  const [copy, setCopy] = useState<{ title: string; description: string; aiMessage: string | null } | null>(null);
  const draft = async () => {
    const result = await netApi.post<{ title: string; description: string; aiMessage: string | null }>(
      "/ai",
      { tool: "listing_copy", catalogueItemId: itemId },
      "Draft ready",
    );
    if (result) setCopy(result);
  };
  return (
    <Section title="Draft listing copy">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Product">
          <NativeSelect
            value={itemId}
            onChange={setItemId}
            options={[{ value: "", label: "Choose a product" }, ...(data?.items ?? []).map((i) => ({ value: i._id, label: i.name }))]}
          />
        </Field>
        <Button size="sm" disabled={!itemId} onClick={() => void draft()}>
          Draft
        </Button>
      </div>
      {copy ? (
        <div className="mt-3 grid gap-2">
          {copy.aiMessage ? <p className="text-xs text-muted-foreground">{copy.aiMessage}</p> : null}
          <Field label="Title"><Input value={copy.title} onChange={(e) => setCopy({ ...copy, title: e.target.value })} /></Field>
          <Field label="Description" hint="Edit, then paste into your store listing.">
            <Textarea rows={8} value={copy.description} onChange={(e) => setCopy({ ...copy, description: e.target.value })} />
          </Field>
          <div>
            <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(`${copy.title}\n\n${copy.description}`)}>
              Copy
            </Button>
          </div>
        </div>
      ) : null}
    </Section>
  );
}

/**
 * The seller Brand Builder (FR-39): name the brand, pick products at
 * suggested prices, publish them to the network storefront, then connect a
 * store. Each step uses the same endpoints as the full panels.
 */
export function BrandBuilderPanel() {
  const [step, setStep] = useState(1);
  const steps = ["Your brand", "Pick products", "Connect a store"];
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        {steps.map((label, i) => (
          <Button key={label} size="sm" variant={step === i + 1 ? "default" : "outline"} onClick={() => setStep(i + 1)}>
            {i + 1}. {label}
          </Button>
        ))}
      </div>
      {step === 1 ? <BrandStep onNext={() => setStep(2)} /> : null}
      {step === 2 ? <ProductsStep onNext={() => setStep(3)} /> : null}
      {step === 3 ? (
        <Section title="Connect a store">
          <p className="text-sm text-muted-foreground">
            Your published products are live on the network storefront. To sell them on your own WooCommerce or Shopify store, connect it and
            the network pushes the listings, stock and tracking for you.
          </p>
          <div className="mt-3">
            <Button size="sm" asChild>
              <a href="?tab=stores">Open store connections</a>
            </Button>
          </div>
        </Section>
      ) : null}
    </div>
  );
}

interface VendorProfile {
  storeName: string;
  slug: string;
  description?: string;
  logo?: string;
}

function BrandStep({ onNext }: { onNext: () => void }) {
  const { data } = useNetworkData<{ vendor: VendorProfile | null }>("/vendors", { me: "1" });
  if (!data) return <Section title="Your brand">Loading…</Section>;
  return <BrandForm vendor={data.vendor} onNext={onNext} />;
}

function BrandForm({ vendor, onNext }: { vendor: VendorProfile | null; onNext: () => void }) {
  const [name, setName] = useState(vendor?.storeName ?? "");
  const [logo, setLogo] = useState(vendor?.logo ?? "");
  const [description, setDescription] = useState(vendor?.description ?? "");
  const save = async () => {
    if (await netApi.post("/vendors", { action: "profile", storeName: name, logo, description }, "Brand saved")) onNext();
  };
  return (
    <Section title="Your brand">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Brand name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Logo URL" hint="A square PNG or SVG works best."><Input value={logo} onChange={(e) => setLogo(e.target.value)} placeholder="https://" /></Field>
        <Field label="About your brand"><Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="flex items-center gap-3 rounded-md border p-3">
          {logo ? <img src={logo} alt="" className="h-12 w-12 rounded object-contain" /> : <div className="h-12 w-12 rounded bg-muted" />}
          <div>
            <div className="font-semibold">{name || "Your brand"}</div>
            <div className="text-xs text-muted-foreground line-clamp-2">{description}</div>
          </div>
        </div>
      </div>
      <div className="mt-3">
        <Button size="sm" disabled={name.trim().length < 2} onClick={() => void save()}>
          Save and pick products
        </Button>
      </div>
    </Section>
  );
}

function ProductsStep({ onNext }: { onNext: () => void }) {
  const [search, setSearch] = useState("");
  const { data, reload } = useNetworkData<{ items: CatalogueOption[] }>("/catalogue", { search });
  const [picked, setPicked] = useState<Record<string, { pricePaise: number; advice?: PriceAdvice }>>({});
  const [publishing, setPublishing] = useState(false);

  const pick = async (item: CatalogueOption) => {
    if (picked[item._id]) {
      const next = { ...picked };
      delete next[item._id];
      setPicked(next);
      return;
    }
    const advice = await netApi.post<PriceAdvice>("/ai", { tool: "price", catalogueItemId: item._id }, "Price suggested");
    setPicked((p) => ({ ...p, [item._id]: { pricePaise: advice?.suggestion.pricePaise ?? item.floorPaise, advice: advice ?? undefined } }));
  };

  const publish = async () => {
    setPublishing(true);
    let ok = 0;
    for (const [catalogueItemId, row] of Object.entries(picked)) {
      if (await netApi.post("/listings", { catalogueItemId, pricePaise: row.pricePaise, storefront: true, publish: true }, "Published")) ok++;
    }
    setPublishing(false);
    void reload();
    if (ok) {
      setPicked({});
      onNext();
    }
  };

  const count = Object.keys(picked).length;
  return (
    <Section
      title="Pick products"
      actions={<Input className="h-9 w-56" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />}
    >
      <DataTable
        rows={data?.items}
        rowKey={(r) => r._id}
        empty="No products are open to you yet."
        columns={[
          {
            label: "Product",
            render: (r) => (
              <div className="flex items-center gap-2">
                {r.image ? <img src={r.image} alt="" className="h-9 w-9 rounded object-cover" /> : null}
                <div>
                  <div className="font-medium">{r.name}</div>
                  <div className="text-xs text-muted-foreground">{r.supplierName}</div>
                </div>
              </div>
            ),
          },
          { label: "Floor", render: (r) => rupees(r.floorPaise) },
          {
            label: "Your price",
            render: (r) => {
              const row = picked[r._id];
              if (!row) return r.listing ? <StatusBadge status={r.listing.status} /> : "—";
              return (
                <div className="grid gap-1">
                  <Input
                    className="h-8 w-28"
                    type="number"
                    min={r.floorPaise / 100}
                    step="0.01"
                    value={row.pricePaise / 100}
                    onChange={(e) => setPicked((p) => ({ ...p, [r._id]: { ...row, pricePaise: Math.round(Number(e.target.value) * 100) } }))}
                  />
                  {row.advice ? <span className="text-xs text-muted-foreground">{profitText(row.advice.suggestion.profit)} at the suggested price</span> : null}
                </div>
              );
            },
          },
          {
            label: "",
            render: (r) => (
              <Button size="sm" variant={picked[r._id] ? "default" : "outline"} onClick={() => void pick(r)}>
                {picked[r._id] ? "Picked" : r.listing ? "Re-price" : "Pick"}
              </Button>
            ),
          },
        ]}
      />
      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" disabled={!count || publishing} onClick={() => void publish()}>
          {publishing ? "Publishing…" : `Publish ${count || ""} to the storefront`}
        </Button>
        <Button size="sm" variant="ghost" onClick={onNext}>
          Skip
        </Button>
      </div>
    </Section>
  );
}
