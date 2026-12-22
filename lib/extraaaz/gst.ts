import { splitInclusiveGst } from "@/lib/finance/waterfall";

/**
 * GST on network documents (FR-32). Intra-state supplies split the tax into
 * CGST and SGST; inter-state supplies charge IGST. Amounts are paise.
 */

export interface GstSplit {
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

/** Indian GST state codes, for the place of supply on an invoice. */
export const GST_STATE_CODES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
  "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
  "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands",
  "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};

const STATE_BY_NAME = new Map(Object.entries(GST_STATE_CODES).map(([code, name]) => [name.toLowerCase(), code]));

/** A state code from a code, a GSTIN, or a state name on an address. */
export function stateCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (/^[0-9]{2}$/.test(v)) return GST_STATE_CODES[v] ? v : null;
  if (/^[0-9]{2}[A-Z0-9]{13}$/i.test(v)) return GST_STATE_CODES[v.slice(0, 2)] ? v.slice(0, 2) : null;
  return STATE_BY_NAME.get(v.toLowerCase()) ?? null;
}

export function splitGst(taxPaise: number, supplierState: string | null, placeOfSupply: string | null): GstSplit {
  const intra = Boolean(supplierState && placeOfSupply && supplierState === placeOfSupply);
  if (!intra) return { cgstPaise: 0, sgstPaise: 0, igstPaise: taxPaise };
  const sgstPaise = Math.floor(taxPaise / 2);
  return { cgstPaise: taxPaise - sgstPaise, sgstPaise, igstPaise: 0 };
}

export interface InvoiceLineInput {
  description: string;
  hsn?: string | null;
  quantity: number;
  /** GST-inclusive line total. */
  grossPaise: number;
  gstRateBp: number;
}

export interface InvoiceLine extends GstSplit {
  description: string;
  hsn: string;
  quantity: number;
  gstRateBp: number;
  taxablePaise: number;
  taxPaise: number;
  grossPaise: number;
}

export interface TaxInvoice {
  number: string;
  date: string;
  seller: { name: string; gstin: string | null; stateCode: string | null; address?: string };
  buyer: { name: string; gstin?: string | null; stateCode: string | null; address?: string };
  placeOfSupply: string | null;
  lines: InvoiceLine[];
  totals: GstSplit & { taxablePaise: number; taxPaise: number; grossPaise: number };
}

export function buildInvoice(input: {
  number: string;
  date: Date;
  seller: TaxInvoice["seller"];
  buyer: TaxInvoice["buyer"];
  lines: InvoiceLineInput[];
}): TaxInvoice {
  const place = input.buyer.stateCode;
  const lines = input.lines.map((l) => {
    const { taxablePaise, taxPaise } = splitInclusiveGst(l.grossPaise, l.gstRateBp);
    return {
      description: l.description,
      hsn: l.hsn || "",
      quantity: l.quantity,
      gstRateBp: l.gstRateBp,
      taxablePaise,
      taxPaise,
      grossPaise: l.grossPaise,
      ...splitGst(taxPaise, input.seller.stateCode, place),
    };
  });
  const sum = (k: keyof InvoiceLine) => lines.reduce((s, l) => s + (l[k] as number), 0);
  return {
    number: input.number,
    date: input.date.toISOString().slice(0, 10),
    seller: input.seller,
    buyer: input.buyer,
    placeOfSupply: place,
    lines,
    totals: {
      taxablePaise: sum("taxablePaise"),
      taxPaise: sum("taxPaise"),
      grossPaise: sum("grossPaise"),
      cgstPaise: sum("cgstPaise"),
      sgstPaise: sum("sgstPaise"),
      igstPaise: sum("igstPaise"),
    },
  };
}

/** GST charged on a commission (a service the platform or a tier supplies), exclusive. */
export function commissionGst(commissionPaise: number, rateBp: number, supplierState: string | null, recipientState: string | null) {
  const taxPaise = Math.round((commissionPaise * rateBp) / 10_000);
  return { taxPaise, ...splitGst(taxPaise, supplierState, recipientState) };
}

/** FY-scoped invoice number: PREFIX/2026-27/000123. */
export function invoiceNumber(prefix: string, date: Date, sequence: number) {
  const y = date.getUTCFullYear();
  const start = date.getUTCMonth() >= 3 ? y : y - 1;
  return `${prefix}/${start}-${String((start + 1) % 100).padStart(2, "0")}/${String(sequence).padStart(6, "0")}`;
}
