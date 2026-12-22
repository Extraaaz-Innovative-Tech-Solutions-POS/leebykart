import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  isShopDomain,
  normaliseSiteUrl,
  shopifyQueryHmac,
  verifyShopifyQuery,
  verifyShopifyWebhook,
  verifyWooSignature,
  wooSignature,
} from "@/lib/extraaaz/stores/signatures";
import { normaliseShopifyOrder, normaliseWooOrder } from "@/lib/extraaaz/stores/normalise";

describe("webhook signatures", () => {
  const body = JSON.stringify({ id: 42, status: "processing" });

  it("accepts WooCommerce's own signature and refuses a tampered body", () => {
    const sig = createHmac("sha256", "s3cret").update(body).digest("base64");
    expect(wooSignature(body, "s3cret")).toBe(sig);
    expect(verifyWooSignature(body, sig, "s3cret")).toBe(true);
    expect(verifyWooSignature(body + " ", sig, "s3cret")).toBe(false);
    expect(verifyWooSignature(body, null, "s3cret")).toBe(false);
    expect(verifyWooSignature(body, sig, "other")).toBe(false);
  });

  it("checks Shopify webhook HMACs", () => {
    const sig = createHmac("sha256", "app-secret").update(body).digest("base64");
    expect(verifyShopifyWebhook(body, sig, "app-secret")).toBe(true);
    expect(verifyShopifyWebhook(body, "bad", "app-secret")).toBe(false);
  });

  it("checks the OAuth query HMAC over the sorted query", () => {
    const params = new URLSearchParams({ shop: "demo.myshopify.com", code: "abc", state: "xyz", timestamp: "1700000000" });
    params.set("hmac", shopifyQueryHmac(params, "app-secret"));
    expect(verifyShopifyQuery(params, "app-secret")).toBe(true);
    params.set("shop", "evil.myshopify.com");
    expect(verifyShopifyQuery(params, "app-secret")).toBe(false);
  });

  it("only takes real shop and site addresses", () => {
    expect(isShopDomain("demo-store.myshopify.com")).toBe(true);
    expect(isShopDomain("demo.myshopify.com.evil.com")).toBe(false);
    expect(isShopDomain("evil.com")).toBe(false);
    expect(normaliseSiteUrl("https://Shop.Example.com/wp-admin/")).toBe("https://shop.example.com");
    expect(normaliseSiteUrl("ftp://x")).toBeNull();
    expect(normaliseSiteUrl("https://user:pass@x.com")).toBeNull();
  });
});

describe("order normalising", () => {
  it("turns a Woo order into GST-inclusive paise lines", () => {
    const order = normaliseWooOrder({
      id: 1001,
      number: "1001",
      status: "processing",
      payment_method: "cod",
      shipping: { first_name: "Asha", last_name: "Rao", address_1: "12 MG Road", city: "Pune", state: "MH", postcode: "411001", country: "IN" },
      billing: { email: "asha@example.com", phone: "9876543210" },
      shipping_total: "50.00",
      shipping_tax: "9.00",
      line_items: [{ product_id: 77, variation_id: 0, quantity: 2, total: "1694.92", total_tax: "305.08", sku: "BOT-1", name: "Bottle" }],
    });
    expect(order.payment).toBe("cod");
    expect(order.cancelled).toBe(false);
    expect(order.shippingPaise).toBe(5900);
    expect(order.lines[0]).toMatchObject({ externalProductId: "77", quantity: 2, unitPricePaise: 1000_00 });
    expect(order.lines[0]!.externalVariantId).toBeUndefined();
    expect(order.customer.address.pincode).toBe("411001");
  });

  it("turns a Shopify order into the same shape, adding tax when prices exclude it", () => {
    const order = normaliseShopifyOrder({
      id: 555,
      name: "#1005",
      financial_status: "paid",
      payment_gateway_names: ["razorpay"],
      taxes_included: false,
      shipping_address: { name: "Ravi", address1: "1 Park St", city: "Kolkata", province: "WB", zip: "700016", country_code: "IN", phone: "+919800000000" },
      total_shipping_price_set: { shop_money: { amount: "0.00" } },
      line_items: [
        { product_id: 9, variant_id: 19, quantity: 1, price: "847.46", tax_lines: [{ price: "152.54" }], title: "Lamp" },
        { product_id: null, quantity: 1, price: "10.00", title: "Tip" },
      ],
    });
    expect(order.payment).toBe("prepaid");
    expect(order.externalNumber).toBe("#1005");
    expect(order.lines).toHaveLength(1);
    expect(order.lines[0]).toMatchObject({ externalProductId: "9", externalVariantId: "19", unitPricePaise: 1000_00 });
  });

  it("reads Shopify COD gateways and cancellations", () => {
    const cod = normaliseShopifyOrder({ id: 1, payment_gateway_names: ["Cash on Delivery (COD)"], line_items: [] });
    expect(cod.payment).toBe("cod");
    const cancelled = normaliseShopifyOrder({ id: 2, cancelled_at: "2026-01-01T00:00:00Z", line_items: [] });
    expect(cancelled.cancelled).toBe(true);
  });
});
