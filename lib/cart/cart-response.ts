import type { CartProductFacts } from "@/lib/cart/cart-products";
import type { CartView } from "@/lib/cart/cart-service";
import {
  DEFAULT_ORDER_QUANTITY_POLICY,
  getNextValidOrderQuantity,
  getOrderQuantityRange,
  validateOrderQuantity,
  type OrderQuantityViolation,
} from "@/lib/products/order-quantity-policy";

/**
 * A line that breaks its product's quantity rule as it stands — the merchant
 * raised a minimum after it was added, or a guest cart merged past a maximum.
 * The line stays, shown with the rule and the quantity that would be taken,
 * and checkout waits for the shopper to change it: never raised or dropped
 * behind their back. A quoted line holds the offer's lot and is never asked.
 */
export function cartLineQuantityIssue(
  item: { quantity?: unknown; quoteId?: unknown },
  fact: CartProductFacts | undefined,
): { reason: OrderQuantityViolation; suggestedQuantity: number | null } | undefined {
  if (!fact || item.quoteId) return undefined;
  // A product without a rule is still held to the per-line cap (999), as
  // checkout holds it: a guest cart merged past it is flagged here first.
  const policy = fact.quantityPolicy ?? DEFAULT_ORDER_QUANTITY_POLICY;
  const quantity = Number(item.quantity);
  const reason = validateOrderQuantity(quantity, policy);
  if (!reason) return undefined;
  return { reason, suggestedQuantity: getNextValidOrderQuantity(quantity, policy) };
}

/**
 * A cart as an API response may show it: its id and its lines.
 *
 * The cart document also carries the checkout snapshot — the shopper's email,
 * phone and addresses, their checkout answers, the recovery and checkout
 * tokens and the session id — and every cart response spread the whole
 * document, so whoever held the cookie (a recovery link hands one out) could
 * read all of it back. Routes add the figures they compute to this.
 */
export function cartResponse<T extends { _id: unknown; items?: unknown }>(
  cart: T,
): { _id: string; items: T["items"] | [] } {
  return { _id: String(cart._id), items: cart.items ?? [] };
}

/**
 * A stored line with what the read endpoints attach from its product.
 *
 * Seller identity is attached per line rather than stored on it: a cart can
 * outlive a vendor rename by weeks, and the name a shopper sees should be the
 * one on the store today. The same goes for the variant's captions
 * (lib/cart/variant-options.ts) and for final sale.
 */
export function withLineFacts<T extends object>(item: T, fact: CartProductFacts | undefined) {
  const policy = fact?.quantityPolicy;
  const quoted = Boolean((item as { quoteId?: unknown }).quoteId);
  // A quoted lot and a pre-order move by their own terms (the offer, the
  // pre-order's quota), not by the shelf, so only a standard line says it.
  const standard = !quoted && (item as { purchaseType?: unknown }).purchaseType !== "preorder";
  return {
    ...item,
    vendorId: fact?.vendorId,
    vendorName: fact?.vendorName,
    variantOptions: fact?.variantOptions,
    finalSale: fact?.finalSale || undefined,
    // Only a rate of its own is sent: absent, the line takes the store's.
    taxRate: typeof fact?.taxRate === "number" ? fact.taxRate : undefined,
    // What the line's stepper may move between, only where the merchant set a
    // rule; a quoted lot cannot be moved at all.
    quantityRule:
      policy && !quoted
        ? {
            min: policy.minOrderQuantity,
            increment: policy.quantityIncrement,
            max: policy.maxOrderQuantity,
          }
        : undefined,
    quantityIssue: cartLineQuantityIssue(item, fact),
    // The most this line may hold right now: the merchant's rule, the shelf
    // and the per-line cap together, in whole packs. 0 when it cannot be
    // bought now.
    maxQuantity:
      standard && typeof fact?.purchasable === "number"
        ? (getOrderQuantityRange(policy ?? DEFAULT_ORDER_QUANTITY_POLICY, fact.purchasable)?.max ?? 0)
        : undefined,
  };
}

/** `GET /api/cart`'s answer for a shopper with a cart identity. */
export function cartViewResponse(view: CartView) {
  if (view.cartId === undefined) {
    return {
      items: [],
      totalItems: 0,
      subtotal: 0,
      sellerCount: 0,
      anySellerOffersPickup: false,
    };
  }
  return {
    _id: view.cartId,
    items: view.lines.map(({ item, facts }) => withLineFacts(item, facts)),
    totalItems: view.totalItems,
    subtotal: view.subtotal,
    shippableSubtotal: view.shippableSubtotal,
    totalWeight: view.totalWeight,
    hasShippableItems: view.hasShippableItems,
    hasDigitalItems: view.hasDigitalItems,
    sellerCount: view.sellerCount,
    anySellerOffersPickup: view.anySellerOffersPickup,
  };
}
