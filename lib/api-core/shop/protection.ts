import type { CheckoutQuote } from "@/contracts/mobile/shop/v1/checkout";
import type { PaymentProtection } from "@/contracts/mobile/shop/v1/common";
import type { CheckoutSettings } from "@/lib/checkout/checkout-config";
import {
  isCashOnlyCheckout,
  PAYMENT_MARK_LABELS,
  paymentMarksOf,
  protectionHeadline,
  protectionPoints,
  protectionSummary,
  type PaymentProtectionFacts,
  type ProtectionSay,
  type ProtectionScope,
} from "@/lib/checkout/payment-protection";
import { resolveItemShipping, type ProductShippingData } from "@/lib/catalog/product-shipping";
import { CANONICAL_CART_WEIGHT_UNIT } from "@/lib/shipping/shipping";
import {
  productReturnWindowDays,
  returnWindowOverridesOf,
  type ReturnWindowProductLike,
} from "@/lib/returns/return-window";
import {
  finalSaleCollectionIdsOf,
  isFinalSaleProduct,
  type FinalSaleProductLike,
} from "@/lib/returns/final-sale";

/**
 * The store's payment protection as the shopper app receives it, worded
 * by the same `protectionPoints` the website prints (lib/checkout/
 * payment-protection.ts) in the path's locale.
 */
export function toAppProtection(
  facts: PaymentProtectionFacts,
  scope: ProtectionScope,
  say: ProtectionSay,
  locale: string,
  webPage: (path: string) => string,
): PaymentProtection {
  const points = protectionPoints(facts, scope, say, locale);
  const headline = protectionHeadline(facts, say);
  return {
    headline,
    title: say("protection.title", "Buyer protection"),
    summary: protectionSummary(points) ?? headline,
    points: points.map((point) => ({
      kind: point.kind,
      title: point.title,
      ...(point.text ? { text: point.text } : {}),
    })),
    paymentMethods: paymentMarksOf(facts).map((id) => ({
      id,
      name: id === "cod" ? say("protection.cod.title", "Cash on delivery") : PAYMENT_MARK_LABELS[id],
    })),
    ...(facts.policyPage ? { policyUrl: webPage("/returns") } : {}),
  };
}

/**
 * The line under the Payment heading, as the web checkout draws it: the
 * store's own, else the built-in one — which, on a store taking cash on
 * delivery alone, speaks of paying in cash rather than of encryption.
 */
export function appCheckoutTrust(
  checkout: CheckoutSettings,
  facts: PaymentProtectionFacts | null,
  say: ProtectionSay,
): CheckoutQuote["trust"] {
  const own = checkout.trust.message.trim();
  const cashOnly = !own && isCashOnlyCheckout(facts);
  const supportText = checkout.trust.supportText.trim();
  return {
    message:
      own ||
      (cashOnly
        ? say("protection.cashOnly", "Pay in cash when your order arrives.")
        : say("checkout.payment.secure", "All transactions are secure and encrypted.")),
    secureBadge: checkout.trust.showSecureBadge && !cashOnly,
    ...(supportText ? { supportText } : {}),
  };
}

type ProtectedProduct = ReturnWindowProductLike &
  FinalSaleProductLike & {
    shipping?: ProductShippingData;
    preorder?: { enabled?: boolean } | null;
  };

/**
 * One product's terms, as its web page answers them (the product template's
 * core, lib/storefront/sections/definitions/product-main.tsx): its own
 * return window when it or a collection sets one, final sale by product and
 * collection, nothing to return for a download, and the cancel rule while
 * it is a pre-order. The app's page has no variant chosen yet, so the
 * product's own answers stand.
 */
export function productProtectionScope(
  product: ProtectedProduct,
  settings: Parameters<typeof returnWindowOverridesOf>[0] &
    Parameters<typeof finalSaleCollectionIdsOf>[0],
  ruleCollections: string[] | undefined,
  storeWindowDays: number | null,
): ProtectionScope {
  const requiresShipping = resolveItemShipping({
    productShipping: product.shipping,
    quantity: 1,
    targetWeightUnit: CANONICAL_CART_WEIGHT_UNIT,
  }).requiresShipping;
  const ownWindow = productReturnWindowDays(
    product,
    returnWindowOverridesOf(settings),
    ruleCollections,
  );
  return {
    kind: "product",
    returns: requiresShipping ? { windowDays: ownWindow ?? storeWindowDays } : null,
    finalSale: isFinalSaleProduct(
      product,
      undefined,
      finalSaleCollectionIdsOf(settings),
      ruleCollections,
    ),
    preorder: Boolean(product.preorder?.enabled),
  };
}
