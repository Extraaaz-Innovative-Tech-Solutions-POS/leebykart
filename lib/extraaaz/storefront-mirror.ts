import "server-only";

import { Types } from "mongoose";
import { Order } from "@/models/order.model";
import { NetworkListing, type ListingRecord } from "@/models/network/catalogue.model";
import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { takeNetworkOrder, timeline, type IntakeLine } from "@/lib/extraaaz/orders";
import { reverseOrder } from "@/lib/extraaaz/settlement";
import type { IOrder } from "@/types";

const toPaise = (major: number | null | undefined) => Math.round((major ?? 0) * 100);

/**
 * Storefront orders that sold a network seller's listing (the seller-owned
 * copy) become network orders, one per seller. Everything else in the order
 * is untouched. Called from the paid-order hook and, for COD, at placement.
 */
export async function mirrorStorefrontOrder(orderId: string) {
  if (!Types.ObjectId.isValid(orderId)) return;
  const order = await Order.findById(orderId).lean<IOrder>();
  if (!order) return;
  const productIds = order.items.map((i) => i.productId);
  const listings = await NetworkListing.find({ storefrontProductId: { $in: productIds } }).lean<ListingRecord[]>();
  if (listings.length === 0) return;
  const byCopy = new Map(listings.map((l) => [String(l.storefrontProductId), l]));
  const perSeller = new Map<string, IntakeLine[]>();
  for (const item of order.items) {
    const listing = byCopy.get(String(item.productId));
    if (!listing) continue;
    const lines = perSeller.get(listing.sellerVendorId) ?? [];
    lines.push({
      productId: String(listing.productId),
      listingId: String(listing._id),
      sku: item.sku,
      title: item.name,
      quantity: item.quantity,
      unitPricePaise: toPaise(item.price),
    });
    perSeller.set(listing.sellerVendorId, lines);
  }
  const networkOnly = perSeller.size === 1 && order.items.every((i) => byCopy.has(String(i.productId)));
  const address = order.shippingAddress;
  const cod = ["cod", "cash_on_delivery"].includes(String(order.paymentMethod).toLowerCase());
  for (const [sellerVendorId, lines] of perSeller) {
    await takeNetworkOrder({
      source: "storefront",
      sellerVendorId,
      storeOrderId: String(order._id),
      externalNumber: order.orderNumber,
      customer: {
        name: address?.fullName || [address?.firstName, address?.lastName].filter(Boolean).join(" "),
        email: order.guestEmail,
        phone: address?.phone,
        address: {
          line1: address?.street,
          line2: address?.apartment,
          city: address?.city,
          state: address?.state,
          pincode: address?.postalCode,
          country: address?.country || "IN",
        },
      },
      payment: cod ? "cod" : "prepaid",
      shippingPaise: networkOnly ? toPaise((order as unknown as { shippingCost?: number }).shippingCost) : 0,
      lines,
    });
  }
}

/** A storefront refund reverses the network shares by the refunded fraction (CM-6). */
export async function mirrorStorefrontRefund(orderId: string) {
  if (!Types.ObjectId.isValid(orderId)) return;
  const networkOrders = await NetworkOrder.find({ storeOrderId: orderId }).lean<NetworkOrderRecord[]>();
  if (networkOrders.length === 0) return;
  const order = await Order.findById(orderId).select("total refundedTotal").lean<{ total: number; refundedTotal?: number }>();
  if (!order) return;
  const orderTotal = toPaise(order.total);
  const refunded = toPaise(order.refundedTotal);
  if (orderTotal <= 0) return;
  for (const n of networkOrders) {
    // Each network order carries its share of the storefront order's refunds.
    const share = Math.min(n.totalPaise, Math.round((refunded * n.totalPaise) / orderTotal));
    const already = n.refundedPaise ?? 0;
    if (share <= already) continue;
    const fraction = Math.min(10_000, Math.max(1, Math.round(((share - already) * 10_000) / n.totalPaise)));
    await reverseOrder(n, "refund", `refund:${n._id}:${share}`, { fraction });
    await NetworkOrder.updateOne(
      { _id: n._id },
      { $set: { refundedPaise: share, ...(share >= n.totalPaise ? { status: "refunded" } : {}) } },
    );
    await timeline(n._id, "refund", `Storefront refund ₹${((share - already) / 100).toFixed(2)} reversed`);
  }
}
