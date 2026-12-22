"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataTable, Field, NativeSelect, Section, useNetworkData } from "@/components/extraaaz/network-ui";
import type { ViewerInfo } from "@/components/extraaaz/network-console";

type Cell = string | number | null;
type Option = { id: string; name: string; kind?: string };

/** Who sees each report (plan §9): the owner sees all; branches see their tree. */
function reportsFor(viewer: ViewerInfo) {
  const scope = viewer.scope;
  const platform = scope.level === "platform";
  const franchise = scope.level === "organisation" && scope.kind === "franchise";
  const supplier = scope.level === "vendor" && scope.vendorKind === "supplier";
  return [
    { value: "dashboard", label: "Dashboard", show: true },
    { value: "suppliers", label: supplier ? "Your dispatch performance" : "Supplier performance", show: platform || supplier },
    { value: "franchises", label: "Franchise performance", show: platform },
    { value: "distributors", label: "Distributor performance", show: platform || franchise },
    { value: "ai", label: "AI usage and cost", show: platform },
    { value: "audit", label: "Audit log", show: platform },
  ].filter((r) => r.show);
}

/** Every report the viewer's tree allows, on screen or as CSV / Excel. */
export function ReportsPanel({ viewer }: { viewer: ViewerInfo }) {
  const options = reportsFor(viewer);
  const { data: filters } = useNetworkData<{ branches: Option[]; categories: Option[]; carriers: Option[] }>("/reports", { filters: "1" });
  const [report, setReport] = useState("dashboard");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [month, setMonth] = useState("");
  const [organisationId, setOrganisationId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [carrier, setCarrier] = useState("");
  const orderReport = !["ai", "audit"].includes(report);
  const query = {
    report,
    from: report === "ai" ? undefined : from,
    to: report === "ai" ? undefined : to,
    month: report === "ai" ? month : undefined,
    organisationId: orderReport ? organisationId : undefined,
    categoryId: orderReport ? categoryId : undefined,
    carrier: orderReport ? carrier : undefined,
  };
  const { data, loading } = useNetworkData<{ sheet: { name: string; columns: string[]; rows: Cell[][] } }>("/reports", query);

  const download = (format: "csv" | "xls") => {
    const params = new URLSearchParams(Object.entries({ ...query, format }).filter(([, v]) => v) as [string, string][]);
    window.open(`/api/extraaaz/reports?${params.toString()}`, "_blank");
  };
  const any = (label: string, list: Option[] | undefined) => [
    { value: "", label },
    ...(list ?? []).map((o) => ({ value: o.id, label: o.kind ? `${o.name} (${o.kind})` : o.name })),
  ];

  return (
    <Section
      title={data?.sheet.name ?? "Reports"}
      actions={
        <>
          <Button size="sm" variant="outline" onClick={() => download("csv")}>
            CSV
          </Button>
          <Button size="sm" variant="outline" onClick={() => download("xls")}>
            Excel
          </Button>
        </>
      }
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Field label="Report">
          <NativeSelect value={report} onChange={setReport} options={options.map(({ value, label }) => ({ value, label }))} />
        </Field>
        {report === "ai" ? (
          <Field label="Month"><Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
        ) : (
          <>
            <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </>
        )}
        {orderReport ? (
          <>
            {viewer.scope.level !== "vendor" ? (
              <Field label="Branch">
                <NativeSelect value={organisationId} onChange={setOrganisationId} options={any("Whole tree", filters?.branches)} />
              </Field>
            ) : null}
            <Field label="Category">
              <NativeSelect value={categoryId} onChange={setCategoryId} options={any("All categories", filters?.categories)} />
            </Field>
            <Field label="Courier">
              <NativeSelect value={carrier} onChange={setCarrier} options={any("All couriers", filters?.carriers)} />
            </Field>
          </>
        ) : null}
      </div>
      {loading && !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <DataTable
          rows={data?.sheet.rows}
          rowKey={(_, i) => String(i)}
          empty="Nothing in this period."
          columns={(data?.sheet.columns ?? []).map((label, index) => ({
            label,
            render: (row: Cell[]) => (row[index] === null || row[index] === undefined ? "—" : String(row[index])),
          }))}
        />
      )}
    </Section>
  );
}
