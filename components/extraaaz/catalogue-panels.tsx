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

interface CatalogueRow {
  _id: string;
  productId: string;
  name: string;
  image: string | null;
  sku: string | null;
  stock: number;
  supplierName: string;
  basePricePaise: number;
  gstRateBp: number;
  floorPaise: number;
  ceilingPaise: number | null;
  visibility: { mode: string; organisationIds: string[] };
  active: boolean;
  listing?: { _id: string; pricePaise: number; status: string; storefront: boolean } | null;
}

const toPaise = (value: string) => Math.round(Number(value) * 100);
const isSeller = (v: ViewerInfo) => v.scope.level === "vendor" && v.scope.vendorKind === "seller";
const isSupplier = (v: ViewerInfo) => v.scope.level === "vendor" && v.scope.vendorKind === "supplier";

export function CataloguePanel({ viewer }: { viewer: ViewerInfo }) {
  const [search, setSearch] = useState("");
  const { data, reload } = useNetworkData<{ items: CatalogueRow[] }>("/catalogue", { search });
  const canTerms = viewer.scope.level === "platform" || isSupplier(viewer);

  return (
    <div className="grid gap-4">
      {canTerms ? <OfferProduct viewer={viewer} onDone={reload} /> : null}
      {isSupplier(viewer) ? <SupplierKey /> : null}
      <Section
        title={isSeller(viewer) ? "Products you can sell" : "Network catalogue"}
        actions={<Input className="h-9 w-56" placeholder="Search name or SKU" value={search} onChange={(e) => setSearch(e.target.value)} />}
      >
        <DataTable
          rows={data?.items}
          rowKey={(r) => r._id}
          empty="No catalogue items yet."
          columns={[
            {
              label: "Product",
              render: (r) => (
                <div className="flex items-center gap-2">
                  {r.image ? <img src={r.image} alt="" className="h-9 w-9 rounded object-cover" /> : null}
                  <div>
                    <div className="font-medium">{r.name}</div>
                    <div className="text-xs text-muted-foreground">{r.sku ?? ""} · {r.supplierName}</div>
                  </div>
                </div>
              ),
            },
            { label: "Stock", render: (r) => r.stock },
            { label: "Base (ex GST)", render: (r) => rupees(r.basePricePaise) },
            { label: "GST", render: (r) => `${r.gstRateBp / 100}%` },
            { label: "Floor", render: (r) => rupees(r.floorPaise) },
            { label: "MRP", render: (r) => (r.ceilingPaise ? rupees(r.ceilingPaise) : "—") },
            ...(isSeller(viewer)
              ? [{ label: "Your listing", render: (r: CatalogueRow) => <ListingEditor row={r} onDone={reload} /> }]
              : [
                  { label: "Visible to", render: (r: CatalogueRow) => (r.visibility.mode === "all" ? "Everyone" : `${r.visibility.mode} ${r.visibility.organisationIds.length}`) },
                  { label: "Status", render: (r: CatalogueRow) => <StatusBadge status={r.active ? "active" : "paused"} /> },
                ]),
            ...(canTerms ? [{ label: "", render: (r: CatalogueRow) => <TermsEditor row={r} onDone={reload} /> }] : []),
          ]}
        />
      </Section>
    </div>
  );
}

type Profit = { ok: true; sellerPaise: number; marginBp: number; taxPaise: number; supplierPaise: number; commissionPaise: number } | { ok: false; reason: string };

export interface PriceAdvice {
  floorPaise: number;
  recentSales: number;
  suggestion: { pricePaise: number; basis: "network_median" | "floor_markup"; profit: Profit };
  atPrice: { pricePaise: number; profit: Profit } | null;
  explanation: string | null;
  aiMessage: string | null;
}

export function profitText(profit: Profit) {
  return profit.ok ? `you keep ${rupees(profit.sellerPaise)} (${(profit.marginBp / 100).toFixed(1)}%)` : profit.reason;
}

function ListingEditor({ row, onDone }: { row: CatalogueRow; onDone: () => void }) {
  const [price, setPrice] = useState(row.listing ? String(row.listing.pricePaise / 100) : String(row.floorPaise / 100));
  const [storefront, setStorefront] = useState(row.listing?.storefront ?? true);
  const [advice, setAdvice] = useState<PriceAdvice | null>(null);
  const save = async (publish: boolean) => {
    const ok = await netApi.post("/listings", { catalogueItemId: row._id, pricePaise: toPaise(price), storefront, publish });
    if (ok) onDone();
  };
  const suggest = async (explain: boolean) => {
    const result = await netApi.post<PriceAdvice>(
      "/ai",
      { tool: "price", catalogueItemId: row._id, pricePaise: toPaise(price) || undefined, explain },
      "Price worked out",
    );
    if (result) setAdvice(result);
  };
  return (
    <div className="grid gap-1">
    <div className="flex flex-wrap items-center gap-2">
      <Input className="h-8 w-28" type="number" min={row.floorPaise / 100} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
      <Button size="sm" variant="ghost" onClick={() => void suggest(false)}>
        Profit
      </Button>
      <label className="flex items-center gap-1 text-xs">
        <input type="checkbox" checked={storefront} onChange={(e) => setStorefront(e.target.checked)} /> Storefront
      </label>
      <Button size="sm" onClick={() => save(true)}>
        {row.listing?.status === "published" ? "Update" : "Publish"}
      </Button>
      {row.listing?.status === "published" ? (
        <Button size="sm" variant="outline" onClick={() => save(false)}>
          Pause
        </Button>
      ) : null}
      {row.listing ? <StatusBadge status={row.listing.status} /> : null}
    </div>
      {advice ? (
        <div className="max-w-xs text-xs text-muted-foreground">
          {advice.atPrice ? <div>At {rupees(advice.atPrice.pricePaise)}: {profitText(advice.atPrice.profit)}</div> : null}
          <div>
            Suggested {rupees(advice.suggestion.pricePaise)} ({advice.suggestion.basis === "network_median" ? `network median of ${advice.recentSales} sales` : "floor + 25%"}):{" "}
            {profitText(advice.suggestion.profit)}{" "}
            <button type="button" className="underline" onClick={() => setPrice(String(advice.suggestion.pricePaise / 100))}>
              Use
            </button>{" "}
            <button type="button" className="underline" onClick={() => void suggest(true)}>
              Why?
            </button>
          </div>
          {advice.explanation ? <div className="whitespace-pre-wrap text-foreground">{advice.explanation}</div> : null}
          {advice.aiMessage ? <div>{advice.aiMessage}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

function TermsEditor({ row, onDone }: { row: CatalogueRow; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [base, setBase] = useState(String(row.basePricePaise / 100));
  const [gst, setGst] = useState(String(row.gstRateBp / 100));
  const [mrp, setMrp] = useState(row.ceilingPaise ? String(row.ceilingPaise / 100) : "");
  const [mode, setMode] = useState(row.visibility.mode);
  const [orgs, setOrgs] = useState(row.visibility.organisationIds.join(","));
  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Terms
      </Button>
    );
  }
  const save = async () => {
    const ok = await netApi.post("/catalogue", {
      productId: row.productId,
      basePricePaise: toPaise(base),
      gstRateBp: Math.round(Number(gst) * 100),
      ceilingPaise: mrp ? toPaise(mrp) : null,
      visibility: { mode, organisationIds: orgs.split(",").map((s) => s.trim()).filter(Boolean) },
    });
    if (ok) {
      setOpen(false);
      onDone();
    }
  };
  return (
    <div className="grid min-w-64 gap-2">
      <Input className="h-8" type="number" step="0.01" value={base} onChange={(e) => setBase(e.target.value)} placeholder="Base ₹ ex GST" />
      <Input className="h-8" type="number" step="0.01" value={gst} onChange={(e) => setGst(e.target.value)} placeholder="GST %" />
      <Input className="h-8" type="number" step="0.01" value={mrp} onChange={(e) => setMrp(e.target.value)} placeholder="MRP ₹ (optional)" />
      <NativeSelect
        value={mode}
        onChange={setMode}
        options={[
          { value: "all", label: "Visible to everyone" },
          { value: "only", label: "Only these organisations" },
          { value: "except", label: "Everyone except" },
        ]}
      />
      {mode !== "all" ? <Input className="h-8" value={orgs} onChange={(e) => setOrgs(e.target.value)} placeholder="Organisation ids, comma separated" /> : null}
      <div className="flex gap-2">
        <Button size="sm" onClick={save}>
          Save
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function OfferProduct({ viewer, onDone }: { viewer: ViewerInfo; onDone: () => void }) {
  const { data, reload } = useNetworkData<{ candidates: { _id: string; name: string; sku?: string; price: number; cost?: number }[] }>("/catalogue", {
    candidates: "1",
  });
  const [productId, setProductId] = useState("");
  const [base, setBase] = useState("");
  const [gst, setGst] = useState("18");
  const submit = async () => {
    const ok = await netApi.post("/catalogue", {
      productId,
      basePricePaise: base ? toPaise(base) : undefined,
      gstRateBp: Math.round(Number(gst) * 100),
    }, "Offered to the network");
    if (ok) {
      setProductId("");
      setBase("");
      onDone();
      void reload();
    }
  };
  return (
    <Section title={viewer.scope.level === "platform" ? "Offer a supplier product to the network" : "Offer one of your products to the network"}>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Product">
          <NativeSelect
            value={productId}
            onChange={(id) => {
              setProductId(id);
              const p = data?.candidates.find((c) => c._id === id);
              if (p) setBase(String(p.cost ?? p.price));
            }}
            options={[{ value: "", label: "Choose a product" }, ...(data?.candidates ?? []).map((c) => ({ value: c._id, label: `${c.name}${c.sku ? ` (${c.sku})` : ""}` }))]}
          />
        </Field>
        <Field label="Base price, ₹ excluding GST" hint="What the supplier is paid per unit">
          <Input type="number" step="0.01" value={base} onChange={(e) => setBase(e.target.value)} />
        </Field>
        <Field label="GST %">
          <Input type="number" step="0.01" value={gst} onChange={(e) => setGst(e.target.value)} />
        </Field>
      </div>
      <Button className="mt-3" disabled={!productId} onClick={submit}>
        Offer
      </Button>
    </Section>
  );
}

function SupplierKey() {
  const [key, setKey] = useState<string | null>(null);
  const issue = async () => {
    if (!window.confirm("Issue a new API key? Any old key stops working.")) return;
    const result = await netApi.post<{ key: string }>("/supplier-keys", {});
    if (result) setKey(result.key);
  };
  return (
    <Section title="Stock API" actions={<Button size="sm" variant="outline" onClick={issue}>Issue key</Button>}>
      <p className="text-sm text-muted-foreground">
        Your systems can push stock by SKU: <code>POST /api/extraaaz/supplier-api/stock</code> with{" "}
        <code>Authorization: Bearer &lt;key&gt;</code> and a body of <code>{`{"items":[{"sku":"ABC-1","stock":40}]}`}</code>.
      </p>
      {key ? (
        <p className="mt-2 break-all rounded bg-muted p-2 font-mono text-xs">{key}</p>
      ) : null}
    </Section>
  );
}

interface UnlistedRow {
  _id: string;
  title: string;
  description?: string;
  targetPricePaise?: number;
  quantity?: number;
  status: string;
  note?: string;
  createdAt: string;
  candidates?: { supplierVendorId: string; name?: string; score?: number; reason?: string }[];
}

export function UnlistedPanel({ viewer }: { viewer: ViewerInfo }) {
  const { data, reload } = useNetworkData<{ requests: UnlistedRow[] }>("/unlisted");
  const isPlatform = viewer.scope.level === "platform";
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [target, setTarget] = useState("");
  const [quantity, setQuantity] = useState("10");

  const request = async () => {
    const ok = await netApi.post("/unlisted", {
      action: "request",
      title,
      description: description || undefined,
      targetPricePaise: target ? toPaise(target) : undefined,
      quantity: Number(quantity) || undefined,
    });
    if (ok) {
      setTitle("");
      setDescription("");
      void reload();
    }
  };
  const decide = async (row: UnlistedRow, status: "sourcing" | "matched" | "rejected") => {
    const catalogueItemId = status === "matched" ? window.prompt("Catalogue item id it matched:") : undefined;
    if (status === "matched" && !catalogueItemId) return;
    const note = window.prompt("Note for the requester (optional):") ?? undefined;
    if (await netApi.post("/unlisted", { action: "decide", id: row._id, status, note, catalogueItemId: catalogueItemId || undefined })) void reload();
  };
  const suggest = async (row: UnlistedRow) => {
    if (await netApi.post("/ai", { tool: "sourcing", requestId: row._id }, "Suppliers ranked")) void reload();
  };

  return (
    <div className="grid gap-4">
      {!isPlatform ? (
        <Section title="Ask for a product nobody lists yet">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="What you need">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Steel water bottle, 1 litre" />
            </Field>
            <Field label="Target selling price, ₹">
              <Input type="number" step="0.01" value={target} onChange={(e) => setTarget(e.target.value)} />
            </Field>
            <Field label="Monthly quantity">
              <Input type="number" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </Field>
            <Field label="Details">
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
            </Field>
          </div>
          <Button className="mt-3" disabled={title.trim().length < 3} onClick={request}>
            Send request
          </Button>
        </Section>
      ) : null}
      <Section title={isPlatform ? "Sourcing queue" : "Your requests"}>
        <DataTable
          rows={data?.requests}
          rowKey={(r) => r._id}
          empty="No requests."
          columns={[
            { label: "Product", render: (r) => <div><div className="font-medium">{r.title}</div><div className="text-xs text-muted-foreground">{r.description}</div></div> },
            { label: "Target", render: (r) => (r.targetPricePaise ? rupees(r.targetPricePaise) : "—") },
            { label: "Qty", render: (r) => r.quantity ?? "—" },
            { label: "Asked", render: (r) => shortDate(r.createdAt) },
            {
              label: "Suggested suppliers",
              render: (r) =>
                r.candidates?.length ? (
                  <ul className="text-xs">
                    {r.candidates.slice(0, 3).map((c) => (
                      <li key={c.supplierVendorId}>{c.name ?? c.supplierVendorId} · {c.score ?? "—"} · {c.reason}</li>
                    ))}
                  </ul>
                ) : (
                  "—"
                ),
            },
            { label: "Status", render: (r) => <StatusBadge status={r.status} /> },
            ...(isPlatform
              ? [
                  {
                    label: "Actions",
                    render: (r: UnlistedRow) =>
                      r.status === "open" || r.status === "sourcing" ? (
                        <div className="flex flex-wrap gap-1">
                          <Button size="sm" variant="outline" onClick={() => suggest(r)}>Rank suppliers</Button>
                          <Button size="sm" variant="outline" onClick={() => decide(r, "sourcing")}>Sourcing</Button>
                          <Button size="sm" onClick={() => decide(r, "matched")}>Matched</Button>
                          <Button size="sm" variant="destructive" onClick={() => decide(r, "rejected")}>Reject</Button>
                        </div>
                      ) : (
                        r.note ?? ""
                      ),
                  },
                ]
              : []),
          ]}
        />
      </Section>
    </div>
  );
}
