import "server-only";

import path from "node:path";
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { fetchStoredFile, readCappedBody } from "@/lib/storage/fetch-stored-file";
import { drawableLogo } from "@/lib/orders/invoice-pdf";
import type { ResolvedBrand } from "@/lib/extraaaz/brand";
import type { TaxInvoice } from "@/lib/extraaaz/gst";
import { GST_STATE_CODES } from "@/lib/extraaaz/gst";

/**
 * Network documents, in the tenant's brand (WL-4): the GST tax invoice, the
 * wallet / commission statement, and the shipping label summary. The logo
 * and colour come from the resolved brand, so a franchise's documents carry
 * its name without a deploy.
 */

const interFont = (weight: 400 | 600 | 700) => ({
  src: path.join(process.cwd(), "public", "fonts", "inter", `inter-${weight}.ttf`),
  fontWeight: weight,
});
Font.register({ family: "Inter", fonts: [interFont(400), interFont(600), interFont(700)] });

const s = StyleSheet.create({
  page: { fontFamily: "Inter", fontSize: 9, padding: 32, color: "#1f2937" },
  header: { flexDirection: "row", justifyContent: "space-between", marginBottom: 16, alignItems: "flex-start" },
  title: { fontSize: 16, fontWeight: 700 },
  muted: { color: "#6b7280" },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: "#e5e7eb", paddingVertical: 4 },
  head: { flexDirection: "row", paddingVertical: 5, color: "#ffffff", fontWeight: 600 },
  cell: { flex: 1, paddingHorizontal: 3 },
  wide: { flex: 3, paddingHorizontal: 3 },
  right: { textAlign: "right" },
  box: { borderWidth: 0.5, borderColor: "#e5e7eb", padding: 8, flex: 1 },
  totals: { marginTop: 10, alignSelf: "flex-end", width: 220 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  footer: { position: "absolute", bottom: 24, left: 32, right: 32, textAlign: "center", color: "#9ca3af", fontSize: 8 },
});

const inr = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function logoUri(url: string | null): Promise<string | undefined> {
  if (!url) return undefined;
  try {
    const absolute = /^https?:\/\//.test(url) ? url : `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}${url.startsWith("/") ? "" : "/"}${url}`;
    const res = await fetchStoredFile(absolute, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return undefined;
    const raw = await readCappedBody(res, 2 * 1024 * 1024);
    if (!raw) return undefined;
    const logo = await drawableLogo(raw, absolute);
    return logo ? `data:${logo.type};base64,${logo.data.toString("base64")}` : undefined;
  } catch {
    return undefined;
  }
}

function Brand({ brand, logo, title, subtitle }: { brand: ResolvedBrand; logo?: string; title: string; subtitle: string }) {
  return (
    <View style={s.header}>
      <View>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf's Image takes no alt; the brand name is printed beside it */}
        {logo ? <Image src={logo} style={{ height: 32, marginBottom: 6, objectFit: "contain" }} /> : null}
        <Text style={[s.title, { color: brand.primaryColor }]}>{brand.name}</Text>
        {brand.supportEmail ? <Text style={s.muted}>{brand.supportEmail}</Text> : null}
        {brand.supportPhone ? <Text style={s.muted}>{brand.supportPhone}</Text> : null}
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text style={s.title}>{title}</Text>
        <Text style={s.muted}>{subtitle}</Text>
      </View>
    </View>
  );
}

function Footer({ brand }: { brand: ResolvedBrand }) {
  return (
    <Text style={s.footer} fixed>
      {brand.poweredByVisible ? "Powered by Lee by Kart · " : ""}This is a computer-generated document.
    </Text>
  );
}

export async function taxInvoicePdf(invoice: TaxInvoice, brand: ResolvedBrand): Promise<Buffer> {
  const logo = await logoUri(brand.logoUrl);
  const intra = invoice.totals.igstPaise === 0 && invoice.totals.taxPaise > 0;
  return renderToBuffer(
    <Document title={`Tax invoice ${invoice.number}`}>
      <Page size="A4" style={s.page}>
        <Brand brand={brand} logo={logo} title="TAX INVOICE" subtitle={`${invoice.number} · ${invoice.date}`} />
        <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
          <View style={s.box}>
            <Text style={{ fontWeight: 600 }}>Sold by</Text>
            <Text>{invoice.seller.name}</Text>
            {invoice.seller.address ? <Text>{invoice.seller.address}</Text> : null}
            <Text>GSTIN: {invoice.seller.gstin || "Unregistered"}</Text>
            <Text>State: {invoice.seller.stateCode ? `${GST_STATE_CODES[invoice.seller.stateCode] ?? ""} (${invoice.seller.stateCode})` : "—"}</Text>
          </View>
          <View style={s.box}>
            <Text style={{ fontWeight: 600 }}>Bill to</Text>
            <Text>{invoice.buyer.name}</Text>
            {invoice.buyer.address ? <Text>{invoice.buyer.address}</Text> : null}
            {invoice.buyer.gstin ? <Text>GSTIN: {invoice.buyer.gstin}</Text> : null}
            <Text>
              Place of supply: {invoice.placeOfSupply ? `${GST_STATE_CODES[invoice.placeOfSupply] ?? ""} (${invoice.placeOfSupply})` : "—"}
            </Text>
          </View>
        </View>
        <View style={[s.head, { backgroundColor: brand.primaryColor }]}>
          <Text style={s.wide}>Item</Text>
          <Text style={s.cell}>HSN</Text>
          <Text style={[s.cell, s.right]}>Qty</Text>
          <Text style={[s.cell, s.right]}>Taxable</Text>
          <Text style={[s.cell, s.right]}>GST %</Text>
          {intra ? (
            <>
              <Text style={[s.cell, s.right]}>CGST</Text>
              <Text style={[s.cell, s.right]}>SGST</Text>
            </>
          ) : (
            <Text style={[s.cell, s.right]}>IGST</Text>
          )}
          <Text style={[s.cell, s.right]}>Total</Text>
        </View>
        {invoice.lines.map((l, i) => (
          <View key={i} style={s.row}>
            <Text style={s.wide}>{l.description}</Text>
            <Text style={s.cell}>{l.hsn || "—"}</Text>
            <Text style={[s.cell, s.right]}>{l.quantity}</Text>
            <Text style={[s.cell, s.right]}>{inr(l.taxablePaise)}</Text>
            <Text style={[s.cell, s.right]}>{(l.gstRateBp / 100).toFixed(1)}</Text>
            {intra ? (
              <>
                <Text style={[s.cell, s.right]}>{inr(l.cgstPaise)}</Text>
                <Text style={[s.cell, s.right]}>{inr(l.sgstPaise)}</Text>
              </>
            ) : (
              <Text style={[s.cell, s.right]}>{inr(l.igstPaise)}</Text>
            )}
            <Text style={[s.cell, s.right]}>{inr(l.grossPaise)}</Text>
          </View>
        ))}
        <View style={s.totals}>
          <View style={s.totalRow}><Text>Taxable value</Text><Text>{inr(invoice.totals.taxablePaise)}</Text></View>
          {intra ? (
            <>
              <View style={s.totalRow}><Text>CGST</Text><Text>{inr(invoice.totals.cgstPaise)}</Text></View>
              <View style={s.totalRow}><Text>SGST</Text><Text>{inr(invoice.totals.sgstPaise)}</Text></View>
            </>
          ) : (
            <View style={s.totalRow}><Text>IGST</Text><Text>{inr(invoice.totals.igstPaise)}</Text></View>
          )}
          <View style={[s.totalRow, { fontWeight: 700, borderTopWidth: 0.5, borderTopColor: "#9ca3af" }]}>
            <Text>Invoice total</Text>
            <Text>{inr(invoice.totals.grossPaise)}</Text>
          </View>
        </View>
        <Footer brand={brand} />
      </Page>
    </Document>,
  );
}

export interface StatementPdfRow {
  date: string;
  description: string;
  creditPaise: number;
  debitPaise: number;
  runningPaise: number;
}

export async function statementPdf(input: {
  brand: ResolvedBrand;
  holder: string;
  period: string;
  rows: StatementPdfRow[];
  summary: { balancePaise: number; heldPaise: number; availablePaise: number };
  commission?: { commissionPaise: number; gstPaise: number };
}): Promise<Buffer> {
  const logo = await logoUri(input.brand.logoUrl);
  return renderToBuffer(
    <Document title={`Statement ${input.holder}`}>
      <Page size="A4" style={s.page}>
        <Brand brand={input.brand} logo={logo} title="STATEMENT" subtitle={`${input.holder} · ${input.period}`} />
        <View style={{ flexDirection: "row", gap: 8, marginBottom: 12 }}>
          <View style={s.box}><Text style={s.muted}>Balance</Text><Text style={{ fontWeight: 700 }}>{inr(input.summary.balancePaise)}</Text></View>
          <View style={s.box}><Text style={s.muted}>On hold</Text><Text style={{ fontWeight: 700 }}>{inr(input.summary.heldPaise)}</Text></View>
          <View style={s.box}><Text style={s.muted}>Available</Text><Text style={{ fontWeight: 700 }}>{inr(input.summary.availablePaise)}</Text></View>
          {input.commission ? (
            <View style={s.box}>
              <Text style={s.muted}>Commission (GST)</Text>
              <Text style={{ fontWeight: 700 }}>{inr(input.commission.commissionPaise)} ({inr(input.commission.gstPaise)})</Text>
            </View>
          ) : null}
        </View>
        <View style={[s.head, { backgroundColor: input.brand.primaryColor }]}>
          <Text style={s.cell}>Date</Text>
          <Text style={s.wide}>Description</Text>
          <Text style={[s.cell, s.right]}>Credit</Text>
          <Text style={[s.cell, s.right]}>Debit</Text>
          <Text style={[s.cell, s.right]}>Balance</Text>
        </View>
        {input.rows.map((r, i) => (
          <View key={i} style={s.row} wrap={false}>
            <Text style={s.cell}>{r.date}</Text>
            <Text style={s.wide}>{r.description}</Text>
            <Text style={[s.cell, s.right]}>{r.creditPaise ? inr(r.creditPaise) : ""}</Text>
            <Text style={[s.cell, s.right]}>{r.debitPaise ? inr(r.debitPaise) : ""}</Text>
            <Text style={[s.cell, s.right]}>{inr(r.runningPaise)}</Text>
          </View>
        ))}
        <Footer brand={input.brand} />
      </Page>
    </Document>,
  );
}

export interface PackingSlipInput {
  brand: ResolvedBrand;
  orderNumber: string;
  date: string;
  shipTo: { name: string; address: string; phone?: string };
  shipFrom: string;
  carrier?: string;
  awb?: string;
  codPaise: number;
  weightGrams: number;
  items: { title: string; sku?: string; quantity: number }[];
}

/** The branded slip packed with each parcel; the courier's own label carries the barcode. */
export async function packingSlipPdf(input: PackingSlipInput): Promise<Buffer> {
  const logo = await logoUri(input.brand.logoUrl);
  return renderToBuffer(
    <Document title={`Packing slip ${input.orderNumber}`}>
      <Page size="A6" style={[s.page, { padding: 18, fontSize: 8 }]}>
        <Brand brand={input.brand} logo={logo} title="PACKING SLIP" subtitle={`${input.orderNumber} · ${input.date}`} />
        <View style={{ flexDirection: "row", gap: 6, marginBottom: 8 }}>
          <View style={s.box}>
            <Text style={{ fontWeight: 600 }}>Deliver to</Text>
            <Text>{input.shipTo.name}</Text>
            <Text>{input.shipTo.address}</Text>
            {input.shipTo.phone ? <Text>{input.shipTo.phone}</Text> : null}
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 6, marginBottom: 8 }}>
          <View style={s.box}>
            <Text style={s.muted}>Courier</Text>
            <Text style={{ fontWeight: 600 }}>{input.carrier ?? "—"}</Text>
            <Text>{input.awb ? `AWB ${input.awb}` : "Not booked"}</Text>
          </View>
          <View style={s.box}>
            <Text style={s.muted}>{input.codPaise ? "Collect on delivery" : "Prepaid"}</Text>
            <Text style={{ fontWeight: 700, fontSize: 11 }}>{input.codPaise ? inr(input.codPaise) : "—"}</Text>
            <Text>{(input.weightGrams / 1000).toFixed(2)} kg</Text>
          </View>
        </View>
        <View style={[s.head, { backgroundColor: input.brand.primaryColor }]}>
          <Text style={s.wide}>Item</Text>
          <Text style={[s.cell, s.right]}>Qty</Text>
        </View>
        {input.items.map((item, i) => (
          <View key={i} style={s.row}>
            <Text style={s.wide}>
              {item.title}
              {item.sku ? ` (${item.sku})` : ""}
            </Text>
            <Text style={[s.cell, s.right]}>{item.quantity}</Text>
          </View>
        ))}
        <Text style={{ marginTop: 8 }}>Return address: {input.shipFrom}</Text>
        <Footer brand={input.brand} />
      </Page>
    </Document>,
  );
}

export function pdfResponse(buffer: Buffer, filename: string): Response {
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
