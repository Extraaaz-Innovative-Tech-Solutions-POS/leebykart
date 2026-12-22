import { ApiClientError } from "@/lib/api/client";
import {
  ORDER_QUANTITY_CAP,
  orderQuantityHint,
  type OrderQuantityPolicy,
  type OrderQuantityViolation,
} from "@/lib/products/order-quantity-policy";

/**
 * The storefront's words for a product's quantity rule — the hint beside a
 * stepper, the "Min. 6" on a card, a refused add, a cart line that breaks it —
 * in the shopper's language, from the `orderQuantity` messages. Every buy box,
 * card and cart design words the rule through here, so none of them tells
 * the shopper something the others do not (lib/products/order-quantity-policy.ts).
 *
 * The server's own sentence is English; the storefront reads the rule it
 * refused from `details.quantityRule` (lib/cart/cart-refusal.ts) instead.
 */

type Values = Record<string, string | number>;

/** The slice of next-intl's translator these helpers use. */
export type QuantityTranslator = {
  (key: string, values?: Values): string;
  has: (key: string) => boolean;
};

function say(t: QuantityTranslator, key: string, fallback: string, values: Values = {}) {
  const full = `orderQuantity.${key}`;
  if (t.has(full)) return t(full as never, values as never);
  return fallback.replace(/\{(\w+)\}/g, (_, token: string) => String(values[token] ?? `{${token}}`));
}

/** "Minimum order: 10", "Sold in packs of 6", "Minimum 12, in packs of 6" — or null. */
export function orderQuantityHintText(
  t: QuantityTranslator,
  policy: OrderQuantityPolicy | null | undefined,
): string | null {
  const hint = policy ? orderQuantityHint(policy) : null;
  if (!hint) return null;
  switch (hint.kind) {
    case "minimum":
      return say(t, "hint.minimum", "Minimum order: {min}", { min: hint.min });
    case "pack":
      return say(t, "hint.pack", "Sold in packs of {increment}", { increment: hint.increment });
    case "minimumInPacks":
      return say(t, "hint.minimumInPacks", "Minimum {min}, in packs of {increment}", {
        min: hint.min,
        increment: hint.increment,
      });
  }
}

/** "Min. 6" for a card, or null when the product sells single units. */
export function orderQuantityBadgeText(
  t: QuantityTranslator,
  policy: OrderQuantityPolicy | null | undefined,
): string | null {
  if (!policy || policy.minOrderQuantity <= 1) return null;
  return say(t, "badge", "Min. {min}", { min: policy.minOrderQuantity });
}

/** A rule's refusal, from the server's `details.quantityRule` or a cart line's issue. */
export type QuantityRuleRefusal = {
  reason: OrderQuantityViolation;
  minQuantity: number;
  quantityIncrement: number;
  maxQuantity: number | null;
  suggestedQuantity: number | null;
};

const REFUSAL_REASONS: ReadonlySet<string> = new Set<OrderQuantityViolation>([
  "moq_not_met",
  "quantity_increment_invalid",
  "quantity_limited",
  "moq_unavailable",
]);

/** The quantity rule a failed cart or checkout request refused, if that is what it was. */
export function quantityRuleRefusalOf(error: unknown): QuantityRuleRefusal | null {
  if (!(error instanceof ApiClientError)) return null;
  return quantityRuleRefusalFromDetails(error.details);
}

/** The same, from a response body's `details` (checkout reads its own JSON). */
export function quantityRuleRefusalFromDetails(details: unknown): QuantityRuleRefusal | null {
  if (!details || typeof details !== "object") return null;
  const { reason, quantityRule } = details as { reason?: unknown; quantityRule?: unknown };
  if (typeof reason !== "string" || !REFUSAL_REASONS.has(reason)) return null;
  if (!quantityRule || typeof quantityRule !== "object") return null;
  const rule = quantityRule as Record<string, unknown>;
  const number = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  return {
    reason: reason as OrderQuantityViolation,
    minQuantity: number(rule.minQuantity) ?? 1,
    quantityIncrement: number(rule.quantityIncrement) ?? 1,
    maxQuantity: number(rule.maxQuantity),
    suggestedQuantity: number(rule.suggestedQuantity),
  };
}

/** The refusal in the shopper's words. `most` overrides the maximum to name (stock or cap). */
export function orderQuantityRefusalText(
  t: QuantityTranslator,
  refusal: QuantityRuleRefusal,
  most?: number,
): string {
  switch (refusal.reason) {
    case "moq_not_met":
      return say(t, "refusal.moqNotMet", "This product is sold in quantities of at least {min}.", {
        min: refusal.minQuantity,
      });
    case "quantity_increment_invalid":
      return say(t, "refusal.incrementInvalid", "This product is sold in multiples of {increment}.", {
        increment: refusal.quantityIncrement,
      });
    case "moq_unavailable":
      return say(t, "refusal.unavailable", "There isn't enough stock to buy the minimum of {min}.", {
        min: refusal.minQuantity,
      });
    case "quantity_limited":
      return say(t, "refusal.limited", "You can order at most {max} of this product.", {
        max: most ?? refusal.maxQuantity ?? refusal.suggestedQuantity ?? refusal.minQuantity,
      });
  }
}

/**
 * What to toast for a failed add or quantity change: the rule in the
 * shopper's words when that is what refused it, else `fallback` (the
 * caller's own wording for any other failure).
 */
export function cartChangeErrorText(
  t: QuantityTranslator,
  error: unknown,
  fallback: string,
): string {
  const refusal = quantityRuleRefusalOf(error);
  if (!refusal) return fallback;
  // Refused past what the line may hold (the merchant's most, the shelf or
  // the cap): the suggestion is that most.
  const most =
    refusal.reason === "quantity_limited" ? (refusal.suggestedQuantity ?? undefined) : undefined;
  return orderQuantityRefusalText(t, refusal, most);
}

/** A cart line that breaks its rule, worded, with the quantity to offer instead. */
export function cartLineIssueText(
  t: QuantityTranslator,
  line: {
    quantityRule?: { min: number; increment: number; max: number | null };
    quantityIssue?: { reason: OrderQuantityViolation; suggestedQuantity: number | null };
  },
): string | null {
  if (!line.quantityIssue) return null;
  // No rule of the merchant's: the line broke the per-line cap alone.
  const rule = line.quantityRule ?? { min: 1, increment: 1, max: null };
  return orderQuantityRefusalText(t, {
    reason: line.quantityIssue.reason,
    minQuantity: rule.min,
    quantityIncrement: rule.increment,
    maxQuantity: rule.max,
    suggestedQuantity: line.quantityIssue.suggestedQuantity,
  });
}

/** "Change to 12": the one-tap fix offered under a line that breaks its rule. */
export function cartLineFixText(t: QuantityTranslator, quantity: number): string {
  return say(t, "useSuggested", "Change to {count}", { count: quantity });
}

/** Beside a shut Checkout button while a line breaks its rule. */
export function cartQuantityBlockedText(t: QuantityTranslator): string {
  return say(t, "checkoutBlocked", "Change the quantities marked above to check out.");
}

/** Under the stepper when not even the minimum is in stock. */
export function orderQuantityUnavailableText(
  t: QuantityTranslator,
  available: number,
  min: number,
): string {
  return say(t, "unavailable", "Only {count} available — the minimum order is {min}.", {
    count: available,
    min,
  });
}

/**
 * Under the stepper when the page moved the shopper's quantity for them: a
 * new choice starts on its minimum, or a smaller shelf took the most down.
 */
export function orderQuantityAdjustedText(t: QuantityTranslator, count: number): string {
  return say(t, "adjusted", "Quantity changed to {count} for this choice.", { count });
}

/** "Subtotal for 6: $120.00" under a stepper holding more than one unit. */
export function orderQuantitySubtotalText(
  t: QuantityTranslator,
  count: number,
  amount: string,
): string {
  return say(t, "subtotal", "Subtotal for {count}: {amount}", { count, amount });
}

/** The add-to-cart toast when more than one unit went in at once. */
export function orderQuantityAddedText(t: QuantityTranslator, count: number): string {
  return say(t, "added", "{count} added to your cart", { count });
}

/** The checkout link back to the cart when a line breaks its rule. */
export function orderQuantityFixInCartText(t: QuantityTranslator): string {
  return say(t, "fixInCart", "Update your cart");
}

/**
 * The quantities a cart line's picker offers: its valid quantities from the
 * minimum in steps of the pack, ten of them at least (more when the line
 * already holds a larger quantity), never past the line's most. The line's
 * own quantity is kept in the list even when it breaks the rule, so the
 * picker shows what the cart holds.
 */
export function cartLineQuantityOptions(
  quantity: number,
  rule?: { min: number; increment: number; max: number | null },
  cap: number = ORDER_QUANTITY_CAP,
): number[] {
  const min = rule?.min ?? 1;
  const increment = rule?.increment ?? 1;
  const most = Math.min(rule?.max ?? cap, cap);
  const options: number[] = [];
  for (let value = min; value <= most; value += increment) {
    if (options.length >= 10 && value > quantity) break;
    options.push(value);
  }
  if (quantity > 0 && !options.includes(quantity)) {
    options.push(quantity);
    options.sort((a, b) => a - b);
  }
  return options;
}
