import { ValidationError } from "@/lib/api/errors";
import {
  getPurchasableQuantity,
  type StockPolicySource,
} from "@/lib/products/stock-policy";
import {
  ORDER_QUANTITY_CAP,
  getNextValidOrderQuantity,
  getOrderQuantityRange,
  hasOrderQuantityRule,
  resolveOrderQuantityPolicy,
  validateOrderQuantity,
  type OrderQuantityPolicy,
  type OrderQuantityPolicySource,
  type OrderQuantityViolation,
} from "@/lib/products/order-quantity-policy";

/**
 * Why the cart would not take a line, in the cart's own words. The mobile API
 * maps each to a reason of its contract (lib/api-core/shop/cart/); the web
 * answers with the message alone.
 */
export type CartRefusalReason =
  /** The product or its variant is no longer sold. */
  | "not_available"
  | "variant_required"
  /** Sold by quote, and this shopper holds no offer for this lot. */
  | "price_on_request"
  | "out_of_stock"
  /** Fewer are available than asked for, or past the merchant's most: see `maxQuantity`. */
  | "quantity_limited"
  /** Pre-orders and regular items are checked out apart, never together. */
  | "mixed_purchase_types"
  | "cart_full"
  /** A quoted line holds the lot the merchant quoted; it can only be removed. */
  | "quoted_quantity"
  /** Refused by the caller's own rules: the app takes no pre-orders yet. */
  | "pre_order"
  /** Refused by the caller's own rules: not sold inside the app. */
  | "not_purchasable_in_app"
  /** Fewer than the merchant's minimum order quantity: see `quantityRule`. */
  | "moq_not_met"
  /** Not a multiple of the pack the product is sold in: see `quantityRule`. */
  | "quantity_increment_invalid"
  /** Too few left to buy even the minimum: see `quantityRule`. */
  | "moq_unavailable";

/**
 * The merchant's quantity rule, as a refusal of it reports it — enough for a
 * client to word the refusal and offer the quantity that would be taken
 * (lib/products/order-quantity-policy.ts).
 */
export type CartQuantityRule = {
  /** The line refused: its product, and its variant when it has one. */
  productId?: string;
  variantId?: string;
  minQuantity: number;
  quantityIncrement: number;
  /** The merchant's own maximum; null when they set none. */
  maxQuantity: number | null;
  requestedQuantity: number;
  /** What would be accepted instead; null when nothing can be bought now. */
  suggestedQuantity: number | null;
};

/**
 * A line the cart will not take.
 *
 * It is a `ValidationError`, so the web answers it exactly as it always has: a
 * 400 with the message. `reason` and `maxQuantity` are for a caller that
 * reacts to why, and are deliberately not `details`, which the web's error
 * envelope would echo — except a quantity rule's refusal, which the
 * storefront words in the shopper's language from `details.quantityRule`.
 */
export class CartRefusal extends ValidationError {
  constructor(
    message: string,
    readonly reason: CartRefusalReason,
    /** With `quantity_limited`: the most this line may hold right now. */
    readonly maxQuantity?: number,
    /** With a quantity rule's reason: the rule and the quantity to offer instead. */
    readonly quantityRule?: CartQuantityRule,
  ) {
    super(message);
    if (quantityRule) this.details = { reason, quantityRule };
  }
}

/**
 * The most units one cart line may hold through a quantity change or an add,
 * on the web (`CartItemQuantitySchema`, `CartAddByIdSchema`) and in the app:
 * the technical cap every channel shares.
 */
export const CART_LINE_QUANTITY_LIMIT = ORDER_QUANTITY_CAP;

type StockedProduct = StockPolicySource &
  OrderQuantityPolicySource & {
    _id?: unknown;
    stock?: number;
    variants?: Array<{ _id?: unknown; stock?: number } & OrderQuantityPolicySource>;
  };

function lineVariant(product: StockedProduct, variantId?: string) {
  if (!variantId) return undefined;
  return product.variants?.find((variant) => String(variant._id) === variantId);
}

/** The stock that limits this line: the variant's when it has one. */
function lineStock(product: StockedProduct, variantId?: string): number | undefined {
  if (!variantId) return product.stock;
  return lineVariant(product, variantId)?.stock;
}

/** The merchant's quantity rule for this line (lib/products/order-quantity-policy.ts). */
export function cartLinePolicy(product: StockedProduct, variantId?: string): OrderQuantityPolicy {
  return resolveOrderQuantityPolicy(product, lineVariant(product, variantId));
}

/** Which line a refusal is about, for a caller that holds several. */
export type CartQuantityLine = { productId?: string; variantId?: string };

function lineOf(product: StockedProduct, variantId?: string): CartQuantityLine {
  return {
    ...(product._id !== undefined && product._id !== null ? { productId: String(product._id) } : {}),
    ...(variantId ? { variantId } : {}),
  };
}

/** The rule as a refusal reports it. */
export function cartQuantityRule(
  policy: OrderQuantityPolicy,
  requestedQuantity: number,
  upperBound?: number,
  line: CartQuantityLine = {},
): CartQuantityRule {
  return {
    ...(line.productId ? { productId: line.productId } : {}),
    ...(line.variantId ? { variantId: line.variantId } : {}),
    minQuantity: policy.minOrderQuantity,
    quantityIncrement: policy.quantityIncrement,
    maxQuantity: policy.maxOrderQuantity,
    requestedQuantity,
    suggestedQuantity: getNextValidOrderQuantity(requestedQuantity, policy, upperBound),
  };
}

/** The refusal in English, for a caller that shows the server's message as it is. */
export function orderQuantityMessage(
  violation: OrderQuantityViolation,
  rule: CartQuantityRule,
  upperBound?: number,
): string {
  switch (violation) {
    case "moq_not_met":
      return `This product is sold in quantities of at least ${rule.minQuantity}.`;
    case "quantity_increment_invalid":
      return `This product is sold in multiples of ${rule.quantityIncrement}.`;
    case "moq_unavailable":
      return `There isn't enough stock to buy the minimum of ${rule.minQuantity}.`;
    case "quantity_limited": {
      const most = Math.min(rule.maxQuantity ?? ORDER_QUANTITY_CAP, upperBound ?? ORDER_QUANTITY_CAP);
      return `You can order at most ${most} of this product.`;
    }
  }
}

/** A refusal of a quantity that breaks the merchant's rule. */
export function orderQuantityRefusal(
  violation: OrderQuantityViolation,
  policy: OrderQuantityPolicy,
  requestedQuantity: number,
  upperBound?: number,
  line: CartQuantityLine = {},
): CartRefusal {
  const rule = cartQuantityRule(policy, requestedQuantity, upperBound, line);
  const range = getOrderQuantityRange(policy, upperBound);
  return new CartRefusal(
    orderQuantityMessage(violation, rule, range?.max),
    violation,
    violation === "quantity_limited" ? range?.max : undefined,
    rule,
  );
}

/**
 * Refuses a quantity the merchant's rule does not allow on this line: below
 * the minimum, off the pack size, past the maximum or the technical cap. Asks
 * nothing of stock — the purchase-type check that follows does, and then
 * `insufficientStock` words it. A quote-priced line is never asked: the offer
 * fixed its lot.
 */
export function assertCartLineQuantity(
  product: StockedProduct,
  variantId: string | undefined,
  quantity: number,
): void {
  const policy = cartLinePolicy(product, variantId);
  const violation = validateOrderQuantity(quantity, policy);
  if (violation) {
    throw orderQuantityRefusal(violation, policy, quantity, undefined, lineOf(product, variantId));
  }
}

/**
 * "Insufficient stock", told apart: nothing left, or less than was asked for.
 * How many are left comes from the stock policy, never from `stock` itself.
 *
 * Under a quantity rule "how many are left" is what the rule lets the shopper
 * take of it — 20 of 23 in packs of 5 — and a shelf below the minimum is not
 * "fewer left" but "cannot be bought now" (`moq_unavailable`).
 */
export function insufficientStock(
  product: StockedProduct,
  variantId?: string,
  requestedQuantity?: number,
): CartRefusal {
  const available = getPurchasableQuantity(product, lineStock(product, variantId));
  const policy = cartLinePolicy(product, variantId);
  if (available > 0 && hasOrderQuantityRule(policy)) {
    const range = getOrderQuantityRange(policy, available);
    if (!range) {
      return orderQuantityRefusal(
        "moq_unavailable",
        policy,
        requestedQuantity ?? policy.minOrderQuantity,
        available,
        lineOf(product, variantId),
      );
    }
    return new CartRefusal(
      "Insufficient stock",
      "quantity_limited",
      range.max,
      requestedQuantity === undefined
        ? undefined
        : cartQuantityRule(policy, requestedQuantity, available, lineOf(product, variantId)),
    );
  }
  return available > 0
    ? new CartRefusal(
        "Insufficient stock",
        "quantity_limited",
        Math.min(available, CART_LINE_QUANTITY_LIMIT),
      )
    : new CartRefusal("Insufficient stock", "out_of_stock");
}

/**
 * A checkout line that breaks the merchant's rule, as checkout refuses it: a
 * `quantity` field error naming the product, with the rule in `details` so the
 * storefront and the app can word it and send the shopper back to the cart.
 */
export function orderQuantityCheckoutError(
  productName: string,
  violation: OrderQuantityViolation,
  policy: OrderQuantityPolicy,
  requestedQuantity: number,
  line: CartQuantityLine = {},
): ValidationError {
  const rule = cartQuantityRule(policy, requestedQuantity, undefined, line);
  const range = getOrderQuantityRange(policy);
  const error = new ValidationError({
    quantity: [`${productName}: ${orderQuantityMessage(violation, rule, range?.max)}`],
  });
  error.details = { reason: violation, quantityRule: { ...rule, productName } };
  return error;
}
