import { ValidationError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { assertCanReadParty, ownWallet, parseParty, walletStatement, walletSummary } from "@/lib/extraaaz/ledger";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";
import { exportResponse, paiseToRupees } from "@/lib/extraaaz/export";
import { pdfResponse, statementPdf } from "@/lib/extraaaz/documents-pdf";
import { brandForOrganisation } from "@/lib/extraaaz/branding";
import { commissionGst, stateCode } from "@/lib/extraaaz/gst";
import { GST } from "@/lib/extraaaz/policy";
import { NetworkOrganisation } from "@/models/network/organisation.model";
import { Vendor } from "@/models/vendor.model";

function parseDate(value?: string) {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** A wallet / commission statement (FR-28, FR-32) as JSON, CSV, Excel or PDF. */
export const GET = networkRoute("statements:read", async ({ request, viewer }) => {
  const party = parseParty(searchParam(request, "party")) ?? ownWallet(viewer);
  if (!party) throw new ValidationError({ party: ["Choose a wallet"] });
  await assertCanReadParty(viewer, party);
  const from = parseDate(searchParam(request, "from"));
  const to = parseDate(searchParam(request, "to"));
  const [rows, summary] = await Promise.all([walletStatement(party, { from, to }), walletSummary(party)]);
  const format = searchParam(request, "format") ?? "json";

  const isOrg = party.kind === "franchise" || party.kind === "distributor";
  const holder = isOrg
    ? await NetworkOrganisation.findById(party.id).select("name kyc.gstin").lean<{ name: string; kyc?: { gstin?: string } }>()
    : await Vendor.findById(party.id).select("storeName network.gstin").lean<{ storeName: string; network?: { gstin?: string } }>();
  const holderName = (holder as { name?: string; storeName?: string } | null)?.name ?? (holder as { storeName?: string } | null)?.storeName ?? "Wallet";
  const holderGstin = isOrg ? (holder as { kyc?: { gstin?: string } } | null)?.kyc?.gstin : (holder as { network?: { gstin?: string } } | null)?.network?.gstin;
  const commissionPaise = rows.filter((r) => r.event === "sale").reduce((s, r) => s + r.creditPaise, 0) - rows.filter((r) => r.event === "reversal").reduce((s, r) => s + r.debitPaise, 0);
  const gst = commissionGst(Math.max(0, commissionPaise), GST.commissionRateBp, stateCode(holderGstin), GST.platformStateCode);

  if (format === "json") {
    return successResponse({ party, holder: holderName, summary, rows, commission: isOrg ? { commissionPaise, ...gst } : null });
  }
  const filename = `statement-${party.kind}-${holderName.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
  if (format === "pdf") {
    const brand = await brandForOrganisation(isOrg ? party.id : viewer.scope.level === "vendor" ? viewer.scope.organisationId : null);
    const period = `${from ? from.toISOString().slice(0, 10) : "start"} to ${(to ?? new Date()).toISOString().slice(0, 10)}`;
    const pdf = await statementPdf({
      brand,
      holder: holderName,
      period,
      summary,
      commission: isOrg ? { commissionPaise, gstPaise: gst.taxPaise } : undefined,
      rows: rows.map((r) => ({
        date: new Date(r.date).toISOString().slice(0, 10),
        description: r.note || r.event,
        creditPaise: r.creditPaise,
        debitPaise: r.debitPaise,
        runningPaise: r.runningPaise,
      })),
    });
    return pdfResponse(pdf, filename);
  }
  return exportResponse(
    {
      name: "Statement",
      columns: ["Date", "Event", "Description", "Credit (₹)", "Debit (₹)", "Balance (₹)", "Available from", "Order", "Key"],
      rows: rows.map((r) => [
        new Date(r.date).toISOString().slice(0, 10),
        r.event,
        r.note,
        paiseToRupees(r.creditPaise),
        paiseToRupees(r.debitPaise),
        paiseToRupees(r.runningPaise),
        r.availableAt ? new Date(r.availableAt).toISOString().slice(0, 10) : r.event === "sale" ? "on delivery" : "",
        r.networkOrderId,
        r.key,
      ]),
    },
    format,
    filename,
  );
});
