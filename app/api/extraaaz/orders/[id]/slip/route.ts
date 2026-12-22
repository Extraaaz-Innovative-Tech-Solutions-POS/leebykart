import { NotFoundError } from "@/lib/api/errors";
import { Vendor } from "@/models/vendor.model";
import { brandForOrganisation } from "@/lib/extraaaz/branding";
import { packingSlipPdf, pdfResponse } from "@/lib/extraaaz/documents-pdf";
import { loadVisibleOrder } from "@/lib/extraaaz/orders";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

type Params = { id: string };

/** A shipment's packing slip, in the seller's branch brand (WL-4). */
export const GET = networkRoute<Params>("orders:read", async ({ request, params, viewer }) => {
  const order = await loadVisibleOrder(viewer, params.id);
  const shipmentId = searchParam(request, "shipment");
  const shipments = (order.shipments ?? []) as Array<(typeof order.shipments)[number] & { _id: unknown }>;
  const shipment = shipmentId ? shipments.find((s) => String(s._id) === shipmentId) : shipments[0];
  if (!shipment) throw new NotFoundError("Shipment");
  const supplier = await Vendor.findById(shipment.supplierVendorId)
    .select("storeName address")
    .lean<{ storeName?: string; address?: { street?: string; city?: string; state?: string; postalCode?: string } }>();
  const addr = order.customer?.address;
  const pdf = await packingSlipPdf({
    brand: await brandForOrganisation(order.orgPath?.[order.orgPath.length - 1] ?? null),
    orderNumber: order.externalNumber ? `${order.number} (#${order.externalNumber})` : order.number ?? "",
    date: new Date(order.createdAt).toLocaleDateString("en-IN"),
    shipTo: {
      name: order.customer?.name ?? "Customer",
      address: [addr?.line1, addr?.line2, addr?.city, addr?.state, addr?.pincode].filter(Boolean).join(", "),
      phone: order.customer?.phone ?? undefined,
    },
    shipFrom: [supplier?.storeName, supplier?.address?.street, supplier?.address?.city, shipment.pickupPincode || supplier?.address?.postalCode]
      .filter(Boolean)
      .join(", "),
    carrier: shipment.carrier ?? undefined,
    awb: shipment.awb ?? undefined,
    codPaise: shipment.codPaise ?? 0,
    weightGrams: shipment.weightGrams ?? 500,
    items: (shipment.lineIndexes ?? []).map((i) => order.lines[i]!).filter(Boolean).map((l) => ({ title: l.title, sku: l.sku ?? undefined, quantity: l.quantity })),
  });
  return pdfResponse(pdf, `slip-${order.number}`);
});
