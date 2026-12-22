import "server-only";

import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { nextSequence } from "@/models/network/withdrawal.model";
import { Vendor } from "@/models/vendor.model";
import { GST } from "@/lib/extraaaz/policy";
import { buildInvoice, invoiceNumber, stateCode, type TaxInvoice } from "@/lib/extraaaz/gst";

/** The tax invoice for a network order, numbered on first issue (gap-free per financial year). */
export async function invoiceForOrder(order: NetworkOrderRecord): Promise<TaxInvoice> {
  const created = order.createdAt ? new Date(order.createdAt) : new Date();
  let number = order.invoiceNumber;
  if (!number) {
    const fy = invoiceNumber(GST.invoicePrefix, created, 0).split("/")[1]!;
    number = invoiceNumber(GST.invoicePrefix, created, await nextSequence(`invoice:${fy}`));
    const set = await NetworkOrder.updateOne(
      { _id: order._id, invoiceNumber: { $exists: false } },
      { $set: { invoiceNumber: number } },
    );
    if (set.modifiedCount === 0) {
      number = (await NetworkOrder.findById(order._id).select("invoiceNumber").lean<{ invoiceNumber?: string }>())?.invoiceNumber ?? number;
    }
  }
  const seller = await Vendor.findById(order.sellerVendorId)
    .select("storeName address network")
    .lean<{ storeName: string; address?: { street?: string; city?: string; state?: string; postalCode?: string }; network?: { gstin?: string } }>();
  const sellerState = stateCode(seller?.network?.gstin) ?? stateCode(seller?.address?.state) ?? GST.platformStateCode;
  const addr = order.customer?.address;
  const lines = order.lines.map((l) => ({
    description: l.title,
    hsn: l.hsn,
    quantity: l.quantity,
    grossPaise: l.unitPricePaise * l.quantity,
    gstRateBp: l.gstRateBp,
  }));
  if ((order.shippingPaise ?? 0) > 0) {
    // Shipping is booked whole to shipping_income by the waterfall; its GST treatment is an open phase 2 question.
    lines.push({ description: "Shipping", hsn: "996812", quantity: 1, grossPaise: order.shippingPaise!, gstRateBp: 0 });
  }
  return buildInvoice({
    number,
    date: created,
    seller: {
      name: seller?.storeName ?? "Seller",
      gstin: seller?.network?.gstin ?? null,
      stateCode: sellerState,
      address: seller?.address ? [seller.address.street, seller.address.city, seller.address.state, seller.address.postalCode].filter(Boolean).join(", ") : undefined,
    },
    buyer: {
      name: order.customer?.name ?? "Customer",
      stateCode: stateCode(addr?.state) ?? sellerState,
      address: addr ? [addr.line1, addr.line2, addr.city, addr.state, addr.pincode].filter(Boolean).join(", ") : undefined,
    },
    lines,
  });
}
