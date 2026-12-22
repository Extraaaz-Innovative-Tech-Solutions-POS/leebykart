/**
 * The one order shape the network engine sees, whatever store sent it (FR-15).
 * Money is paise and GST inclusive.
 */
export interface NormalisedOrder {
  externalId: string;
  externalNumber: string;
  payment: "prepaid" | "cod";
  cancelled: boolean;
  customer: {
    name?: string;
    email?: string;
    phone?: string;
    address: { line1?: string; line2?: string; city?: string; state?: string; pincode?: string; country?: string };
  };
  shippingPaise: number;
  lines: Array<{ externalProductId: string; externalVariantId?: string; sku?: string; title: string; quantity: number; unitPricePaise: number }>;
}

const paise = (value: unknown) => Math.round(Number(value ?? 0) * 100) || 0;
const str = (value: unknown) => (value == null || value === "" ? undefined : String(value));

type WooOrder = {
  id: number | string;
  number?: string;
  status?: string;
  payment_method?: string;
  billing?: Record<string, string>;
  shipping?: Record<string, string>;
  shipping_total?: string;
  shipping_tax?: string;
  line_items?: Array<{
    product_id: number | string;
    variation_id?: number | string;
    quantity: number;
    total?: string;
    total_tax?: string;
    sku?: string;
    name?: string;
  }>;
};

export function normaliseWooOrder(order: WooOrder): NormalisedOrder {
  const ship = order.shipping ?? {};
  const bill = order.billing ?? {};
  return {
    externalId: String(order.id),
    externalNumber: String(order.number ?? order.id),
    payment: order.payment_method === "cod" ? "cod" : "prepaid",
    cancelled: ["cancelled", "refunded", "failed", "trash"].includes(String(order.status)),
    customer: {
      name: [ship.first_name || bill.first_name, ship.last_name || bill.last_name].filter(Boolean).join(" ") || undefined,
      email: str(bill.email),
      phone: str(ship.phone || bill.phone),
      address: {
        line1: str(ship.address_1 || bill.address_1),
        line2: str(ship.address_2 || bill.address_2),
        city: str(ship.city || bill.city),
        state: str(ship.state || bill.state),
        pincode: str(ship.postcode || bill.postcode),
        country: str(ship.country || bill.country) ?? "IN",
      },
    },
    shippingPaise: paise(order.shipping_total) + paise(order.shipping_tax),
    lines: (order.line_items ?? []).map((l) => {
      const quantity = Math.max(1, Number(l.quantity) || 1);
      // Woo's `total` is after discounts and before tax; the network prices are GST inclusive.
      const linePaise = paise(l.total) + paise(l.total_tax);
      return {
        externalProductId: String(l.product_id),
        externalVariantId: l.variation_id && String(l.variation_id) !== "0" ? String(l.variation_id) : undefined,
        sku: str(l.sku),
        title: l.name ?? "Item",
        quantity,
        unitPricePaise: Math.round(linePaise / quantity),
      };
    }),
  };
}

type ShopifyOrder = {
  id: number | string;
  name?: string;
  order_number?: number;
  cancelled_at?: string | null;
  financial_status?: string;
  payment_gateway_names?: string[];
  taxes_included?: boolean;
  email?: string;
  phone?: string;
  customer?: { first_name?: string; last_name?: string; email?: string; phone?: string };
  shipping_address?: Record<string, string> | null;
  billing_address?: Record<string, string> | null;
  total_shipping_price_set?: { shop_money?: { amount?: string } };
  line_items?: Array<{
    product_id: number | string | null;
    variant_id?: number | string | null;
    quantity: number;
    price: string;
    sku?: string;
    title?: string;
    total_discount?: string;
    tax_lines?: Array<{ price: string }>;
    discount_allocations?: Array<{ amount: string }>;
  }>;
};

export function normaliseShopifyOrder(order: ShopifyOrder): NormalisedOrder {
  const ship = order.shipping_address ?? order.billing_address ?? {};
  const gateways = (order.payment_gateway_names ?? []).map((g) => g.toLowerCase());
  const cod = gateways.some((g) => g.includes("cash on delivery") || g === "cod" || g.includes("(cod)"));
  return {
    externalId: String(order.id),
    externalNumber: order.name ?? String(order.order_number ?? order.id),
    payment: cod ? "cod" : "prepaid",
    cancelled: Boolean(order.cancelled_at) || ["refunded", "voided"].includes(String(order.financial_status)),
    customer: {
      name: ship.name || [order.customer?.first_name, order.customer?.last_name].filter(Boolean).join(" ") || undefined,
      email: str(order.email ?? order.customer?.email),
      phone: str(ship.phone ?? order.phone ?? order.customer?.phone),
      address: {
        line1: str(ship.address1),
        line2: str(ship.address2),
        city: str(ship.city),
        state: str(ship.province),
        pincode: str(ship.zip),
        country: str(ship.country_code) ?? "IN",
      },
    },
    shippingPaise: paise(order.total_shipping_price_set?.shop_money?.amount),
    lines: (order.line_items ?? [])
      .filter((l) => l.product_id != null)
      .map((l) => {
        const quantity = Math.max(1, Number(l.quantity) || 1);
        const discount =
          (l.discount_allocations ?? []).reduce((s, d) => s + paise(d.amount), 0) || paise(l.total_discount);
        const tax = order.taxes_included ? 0 : (l.tax_lines ?? []).reduce((s, t) => s + paise(t.price), 0);
        const linePaise = paise(l.price) * quantity - discount + tax;
        return {
          externalProductId: String(l.product_id),
          externalVariantId: l.variant_id != null ? String(l.variant_id) : undefined,
          sku: str(l.sku),
          title: l.title ?? "Item",
          quantity,
          unitPricePaise: Math.round(linePaise / quantity),
        };
      }),
  };
}
