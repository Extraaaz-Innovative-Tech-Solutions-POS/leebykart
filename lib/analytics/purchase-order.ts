import type { IOrder } from "@/types";

type PurchaseOrder = Pick<Partial<IOrder>,
  "_id" | "orderNumber" | "currency" | "total" | "items" |
  "status" | "paymentStatus" | "paymentMethod" | "codAdvance"
>;

/** Public analytics fields only, after the caller has established ownership. */
export function purchaseOrderForAnalytics(order: PurchaseOrder) {
  if (!order.orderNumber || !order.currency || !/^[A-Z]{3}$/.test(order.currency)) return null;
  if (!Number.isFinite(order.total) || Number(order.total) < 0) return null;
  if (order.status === "cancelled") return null;
  const paid = order.paymentStatus === "paid" || order.paymentStatus === "partially_paid";
  const cod = order.paymentMethod === "cod" || order.paymentMethod === "cash_on_delivery";
  const plainCod = cod && !order.codAdvance?.amount && order.paymentStatus === "pending";
  if (!paid && !plainCod) return null;
  if (!order.items?.length || order.items.some((item) =>
    !item.productId || !item.name || !Number.isFinite(item.price) || item.price < 0 ||
    !Number.isInteger(item.quantity) || item.quantity < 1,
  )) return null;
  return {
    _id: String(order._id),
    orderNumber: order.orderNumber,
    currency: order.currency,
    total: order.total,
    paymentMethod: order.paymentMethod,
    items: order.items.map((item) => ({
      productId: String(item.productId),
      variantId: item.variantId ? String(item.variantId) : undefined,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
    })),
  };
}
