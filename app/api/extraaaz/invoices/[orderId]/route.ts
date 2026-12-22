import { invoiceForOrder } from "@/lib/extraaaz/invoices";
import { pdfResponse, taxInvoicePdf } from "@/lib/extraaaz/documents-pdf";
import { brandForOrganisation } from "@/lib/extraaaz/branding";
import { loadVisibleOrder } from "@/lib/extraaaz/orders";
import { networkRoute } from "@/lib/extraaaz/route";

type Params = { orderId: string };

/** The GST tax invoice for a network order, in the brand of the seller's nearest branch (WL-4). */
export const GET = networkRoute<Params>("invoices:read", async ({ params, viewer }) => {
  const order = await loadVisibleOrder(viewer, params.orderId);
  const invoice = await invoiceForOrder(order);
  const brand = await brandForOrganisation(order.orgPath?.[order.orgPath.length - 1] ?? null);
  const pdf = await taxInvoicePdf(invoice, brand);
  return pdfResponse(pdf, `${invoice.number.replace(/[^\w-]+/g, "-")}.pdf`);
});
