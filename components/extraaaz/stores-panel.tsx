"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast-notification";
import { DataTable, Field, Section, StatusBadge, netApi, shortDate, useNetworkData } from "@/components/extraaaz/network-ui";
import type { ViewerInfo } from "@/components/extraaaz/network-console";

interface ConnectionRow {
  _id: string;
  platform: "woocommerce" | "shopify";
  shopDomain: string;
  name?: string;
  status: string;
  webhooks: number;
  installedAt?: string;
  health?: { lastSuccessAt?: string; lastErrorAt?: string; lastError?: string; consecutiveFailures?: number };
}

interface EventRow {
  _id: string;
  topic: string;
  status: string;
  attempts: number;
  error?: string;
  createdAt: string;
}

export function StoresPanel({ viewer }: { viewer: ViewerInfo }) {
  const { data, reload } = useNetworkData<{ connections: ConnectionRow[] }>("/stores");
  const [eventsFor, setEventsFor] = useState<string | null>(null);
  const isSeller = viewer.scope.level === "vendor" && viewer.scope.vendorKind === "seller";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("connected")) toast.success(`Connected ${params.get("connected")}`);
    if (params.get("error")) toast.error(params.get("error")!);
  }, []);

  const act = async (action: string, id: string, success: string) => {
    if (action === "disconnect" && !window.confirm("Disconnect this store? Products stay on the store but stop syncing.")) return;
    if (await netApi.post("/stores", { action, id }, success)) void reload();
  };

  return (
    <div className="grid gap-4">
      {isSeller ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <ConnectWoo onDone={reload} />
          <ConnectShopify />
        </div>
      ) : null}
      <Section title="Connected stores">
        <DataTable
          rows={data?.connections}
          rowKey={(c) => c._id}
          empty={isSeller ? "Connect a WooCommerce or Shopify store to sell there." : "No connected stores in your network yet."}
          columns={[
            { label: "Store", render: (c) => <div><div className="font-medium">{c.name || c.shopDomain}</div><div className="text-xs text-muted-foreground">{c.shopDomain} · ID {c._id}</div></div> },
            { label: "Platform", render: (c) => (c.platform === "shopify" ? "Shopify" : "WooCommerce") },
            { label: "Status", render: (c) => <StatusBadge status={c.status === "error" ? "error" : c.status} /> },
            { label: "Webhooks", render: (c) => c.webhooks },
            { label: "Last success", render: (c) => shortDate(c.health?.lastSuccessAt) },
            {
              label: "Last error",
              render: (c) =>
                c.health?.lastError ? (
                  <span className="text-xs text-destructive" title={c.health.lastError}>
                    {shortDate(c.health.lastErrorAt)} · {c.health.lastError.slice(0, 60)}
                  </span>
                ) : (
                  "—"
                ),
            },
            {
              label: "Actions",
              render: (c) => (
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="outline" onClick={() => act("test", c._id, "The store answered")}>Test</Button>
                  {isSeller ? <Button size="sm" variant="outline" onClick={() => act("push_all", c._id, "Pushed")}>Push products</Button> : null}
                  <Button size="sm" variant="ghost" onClick={() => setEventsFor(eventsFor === c._id ? null : c._id)}>Webhooks</Button>
                  {isSeller ? <Button size="sm" variant="destructive" onClick={() => act("disconnect", c._id, "Disconnected")}>Disconnect</Button> : null}
                </div>
              ),
            },
          ]}
        />
      </Section>
      {eventsFor ? <EventsTable connectionId={eventsFor} /> : null}
    </div>
  );
}

function EventsTable({ connectionId }: { connectionId: string }) {
  const { data } = useNetworkData<{ events: EventRow[] }>("/stores", { events: connectionId });
  return (
    <Section title="Recent webhooks">
      <DataTable
        rows={data?.events}
        rowKey={(e) => e._id}
        empty="No webhooks received yet."
        columns={[
          { label: "Received", render: (e) => new Date(e.createdAt).toLocaleString("en-IN") },
          { label: "Topic", render: (e) => e.topic },
          { label: "Outcome", render: (e) => <StatusBadge status={e.status} /> },
          { label: "Attempts", render: (e) => e.attempts },
          { label: "Note", render: (e) => <span className="text-xs">{e.error ?? ""}</span> },
        ]}
      />
    </Section>
  );
}

function ConnectWoo({ onDone }: { onDone: () => void }) {
  const [siteUrl, setSiteUrl] = useState("");
  const [consumerKey, setKey] = useState("");
  const [consumerSecret, setSecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState<string | null>(null);
  const submit = async () => {
    const result = await netApi.post<{ webhookSecret: string }>("/stores", { action: "connect_woo", siteUrl, consumerKey, consumerSecret });
    if (result) {
      setWebhookSecret(result.webhookSecret);
      setKey("");
      setSecret("");
      onDone();
    }
  };
  return (
    <Section title="Connect WooCommerce">
      <p className="mb-3 text-sm text-muted-foreground">
        In WordPress: WooCommerce → Settings → Advanced → REST API → Add key, with Read/Write access. Install the Lee by Kart for
        WooCommerce plugin to show tracking on orders.
      </p>
      <div className="grid gap-3">
        <Field label="Store address">
          <Input value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="https://shop.example.com" />
        </Field>
        <Field label="Consumer key">
          <Input value={consumerKey} onChange={(e) => setKey(e.target.value)} placeholder="ck_…" />
        </Field>
        <Field label="Consumer secret">
          <Input type="password" value={consumerSecret} onChange={(e) => setSecret(e.target.value)} placeholder="cs_…" />
        </Field>
      </div>
      <Button className="mt-3" disabled={!siteUrl || !consumerKey || !consumerSecret} onClick={submit}>
        Connect
      </Button>
      {webhookSecret ? (
        <p className="mt-3 break-all rounded bg-muted p-2 text-xs">
          Webhook secret for the plugin settings (shown once): <span className="font-mono">{webhookSecret}</span>
        </p>
      ) : null}
    </Section>
  );
}

function ConnectShopify() {
  const [shop, setShop] = useState("");
  useEffect(() => {
    const fromLaunch = new URLSearchParams(window.location.search).get("shop");
    if (fromLaunch) setShop(fromLaunch);
  }, []);
  const submit = async () => {
    const result = await netApi.post<{ url: string }>("/stores", { action: "shopify_install", shop }, "Opening Shopify…");
    if (result?.url) window.location.href = result.url;
  };
  return (
    <Section title="Connect Shopify">
      <p className="mb-3 text-sm text-muted-foreground">Enter your shop&apos;s myshopify.com address. Shopify asks you to approve the app, then brings you back here.</p>
      <Field label="Shop">
        <Input value={shop} onChange={(e) => setShop(e.target.value)} placeholder="your-shop.myshopify.com" />
      </Field>
      <Button className="mt-3" disabled={!shop} onClick={submit}>
        Install the app
      </Button>
    </Section>
  );
}
