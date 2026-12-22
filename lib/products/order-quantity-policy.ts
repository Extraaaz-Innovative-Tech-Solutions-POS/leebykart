/**
 * Single source of truth for "how many of this may one order take?" — the
 * merchant's minimum order quantity (MOQ), the step it is sold in, and an
 * optional most per order. See docs/MOQ_IMPLEMENTATION_GUIDELINE_BN.md.
 *
 * The product page, quick view, cards, the cart routes (web and app), the AI
 * sales agent and checkout all read the helpers here rather than the stored
 * fields, so what the stepper offers and what the server accepts can never
 * disagree — the reason lib/products/stock-policy.ts exists for stock.
 *
 * The rule:
 *
 *   quantity >= minOrderQuantity
 *   quantity % quantityIncrement == 0
 *   quantity <= maxOrderQuantity            (when the merchant set one)
 *
 * The increment is a pack size, not a step counted from the minimum: the
 * minimum and maximum must themselves be multiples of it, so any two valid
 * quantities add up to a valid one. Adding the same product twice, or a guest
 * cart merging into an account's, can then break nothing but the maximum.
 *
 * A rule applies to each cart line on its own, so two variants never pool
 * their units to reach a minimum. Quote-priced lines, POS and staff-made
 * orders are outside it: those callers simply do not ask.
 *
 * Pure and free of server imports, so client components import it too.
 */

/**
 * The most units of one product a single line may hold, on every channel: the
 * web cart, the app, the AI sales agent, an untracked product, and the
 * merchant's own minimum and maximum.
 */
export const ORDER_QUANTITY_CAP = 999;

export type OrderQuantityPolicy = {
  minOrderQuantity: number;
  quantityIncrement: number;
  /** `null`: the merchant set no maximum (the technical cap still applies). */
  maxOrderQuantity: number | null;
};

type StoredPolicy = {
  minOrderQuantity?: unknown;
  quantityIncrement?: unknown;
  maxOrderQuantity?: unknown;
} | null;

/** What the resolver reads off a product, or a variant once overrides exist. */
export type OrderQuantityPolicySource = {
  orderQuantityPolicy?: StoredPolicy;
};

export const DEFAULT_ORDER_QUANTITY_POLICY: Readonly<OrderQuantityPolicy> = Object.freeze({
  minOrderQuantity: 1,
  quantityIncrement: 1,
  maxOrderQuantity: null,
});

function wholeNumber(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 ? number : undefined;
}

/**
 * A stored policy as a complete one, or null when there is none. Lean reads
 * and documents saved before the field existed come without it, so defaults
 * are filled here rather than trusted to the schema.
 */
function readStoredPolicy(stored: StoredPolicy | undefined): OrderQuantityPolicy | null {
  if (!stored || typeof stored !== "object") return null;
  return {
    minOrderQuantity: wholeNumber(stored.minOrderQuantity) ?? 1,
    quantityIncrement: wholeNumber(stored.quantityIncrement) ?? 1,
    maxOrderQuantity: wholeNumber(stored.maxOrderQuantity) ?? null,
  };
}

/**
 * The policy a line of this product (and variant) is held to: the variant's
 * own, else the product's, else the default. A variant's policy replaces the
 * product's whole, never field by field — so a variant can drop a product
 * maximum with `maxOrderQuantity: null`. The product form does not offer
 * variant policies yet; the resolver reads them first so adding that later
 * changes no caller.
 */
export function resolveOrderQuantityPolicy(
  product: OrderQuantityPolicySource | null | undefined,
  variant?: OrderQuantityPolicySource | null,
): OrderQuantityPolicy {
  return (
    readStoredPolicy(variant?.orderQuantityPolicy) ??
    readStoredPolicy(product?.orderQuantityPolicy) ?? { ...DEFAULT_ORDER_QUANTITY_POLICY }
  );
}

/** True when the policy asks anything of a shopper: a minimum, a pack or a maximum. */
export function hasOrderQuantityRule(policy: OrderQuantityPolicy): boolean {
  return (
    policy.minOrderQuantity > 1 ||
    policy.quantityIncrement > 1 ||
    policy.maxOrderQuantity !== null
  );
}

/**
 * The policy to keep on an order line: what the shopper was held to, or
 * nothing when no rule applied (no rule, or a quote that fixed the lot).
 */
export function orderQuantityPolicySnapshot(
  product: OrderQuantityPolicySource | null | undefined,
  variant: OrderQuantityPolicySource | null | undefined,
  quoted: boolean,
): OrderQuantityPolicy | undefined {
  if (quoted) return undefined;
  const policy = resolveOrderQuantityPolicy(product, variant);
  return hasOrderQuantityRule(policy) ? policy : undefined;
}

export type OrderQuantityPolicyField =
  | "minOrderQuantity"
  | "quantityIncrement"
  | "maxOrderQuantity";

/**
 * Why a configuration cannot be saved. `lower` / `upper` are the nearest
 * values that would be accepted, for the message to suggest (`lower` is absent
 * when no multiple of the increment lies below the value).
 */
export type OrderQuantityPolicyIssue =
  | { field: OrderQuantityPolicyField; code: "whole"; cap: number }
  | { field: "minOrderQuantity" | "maxOrderQuantity"; code: "notMultiple"; increment: number; lower?: number; upper?: number }
  | { field: "maxOrderQuantity"; code: "belowMinimum"; minimum: number };

function multiplesAround(value: number, increment: number, cap: number) {
  const lower = Math.floor(value / increment) * increment;
  const upper = Math.ceil(value / increment) * increment;
  return {
    ...(lower >= 1 ? { lower } : {}),
    ...(upper <= cap ? { upper } : {}),
  };
}

/**
 * What is wrong with a configuration a merchant is about to save, if
 * anything. A wrong value is never rounded or clamped into a right one: the
 * form says which field and what would work.
 */
export function validateOrderQuantityPolicy(
  input: { minOrderQuantity?: unknown; quantityIncrement?: unknown; maxOrderQuantity?: unknown },
  cap: number = ORDER_QUANTITY_CAP,
): OrderQuantityPolicyIssue[] {
  const issues: OrderQuantityPolicyIssue[] = [];
  const inRange = (value: unknown) => {
    const number = wholeNumber(value);
    return number !== undefined && number <= cap ? number : undefined;
  };
  const minimum = inRange(input.minOrderQuantity);
  const increment = inRange(input.quantityIncrement);
  const hasMaximum = input.maxOrderQuantity !== null && input.maxOrderQuantity !== undefined;
  const maximum = hasMaximum ? inRange(input.maxOrderQuantity) : null;

  if (minimum === undefined) issues.push({ field: "minOrderQuantity", code: "whole", cap });
  if (increment === undefined) issues.push({ field: "quantityIncrement", code: "whole", cap });
  if (maximum === undefined) issues.push({ field: "maxOrderQuantity", code: "whole", cap });
  if (increment === undefined) return issues;

  if (minimum !== undefined && minimum % increment !== 0) {
    issues.push({
      field: "minOrderQuantity",
      code: "notMultiple",
      increment,
      ...multiplesAround(minimum, increment, cap),
    });
  }
  if (typeof maximum === "number") {
    if (minimum !== undefined && maximum < minimum) {
      issues.push({ field: "maxOrderQuantity", code: "belowMinimum", minimum });
    } else if (maximum % increment !== 0) {
      issues.push({
        field: "maxOrderQuantity",
        code: "notMultiple",
        increment,
        ...multiplesAround(maximum, increment, cap),
      });
    }
  }
  return issues;
}

/** The quantities one line may hold right now: `min`, `min + increment`, … `max`. */
export type OrderQuantityRange = {
  min: number;
  max: number;
  increment: number;
};

/**
 * What a shopper may choose right now. `purchasable` is what stock (or a
 * pre-order's quota) allows — `getPurchasableQuantity` for a standard line.
 * The upper bound is the smallest of the merchant's maximum, the technical cap
 * and `purchasable`, brought down to a multiple of the increment.
 *
 * Null when not even the minimum can be bought: stock 3 against a minimum of 6
 * is not "add 3", it is "cannot be bought now".
 */
export function getOrderQuantityRange(
  policy: OrderQuantityPolicy,
  purchasable: number = Number.POSITIVE_INFINITY,
): OrderQuantityRange | null {
  const available = Number.isNaN(purchasable) ? 0 : purchasable;
  const upper = Math.min(
    policy.maxOrderQuantity ?? ORDER_QUANTITY_CAP,
    ORDER_QUANTITY_CAP,
    Math.max(0, available),
  );
  const max = Math.floor(upper / policy.quantityIncrement) * policy.quantityIncrement;
  if (max < policy.minOrderQuantity) return null;
  return { min: policy.minOrderQuantity, max, increment: policy.quantityIncrement };
}

/** Why a quantity cannot be ordered, in the cart's own words. */
export type OrderQuantityViolation =
  | "moq_not_met"
  | "quantity_increment_invalid"
  | "quantity_limited"
  | "moq_unavailable";

/**
 * Why `quantity` breaks the policy, or null when it keeps it. With
 * `effectiveUpperBound` left at its default only the merchant's rule and the
 * technical cap are asked; pass what stock allows to ask about stock too.
 */
export function validateOrderQuantity(
  quantity: number,
  policy: OrderQuantityPolicy,
  effectiveUpperBound: number = Number.POSITIVE_INFINITY,
): OrderQuantityViolation | null {
  const range = getOrderQuantityRange(policy, effectiveUpperBound);
  if (!range) return "moq_unavailable";
  if (quantity < range.min) return "moq_not_met";
  if (quantity % range.increment !== 0) return "quantity_increment_invalid";
  if (quantity > range.max) return "quantity_limited";
  return null;
}

/**
 * The quantity to suggest instead of `quantity`: the smallest valid one at or
 * above it, else the largest the line may hold. Never one past a limit, and
 * null when no quantity can be bought at all. Offered, never applied — a
 * shopper's bill is not raised behind their back.
 */
export function getNextValidOrderQuantity(
  quantity: number,
  policy: OrderQuantityPolicy,
  effectiveUpperBound: number = Number.POSITIVE_INFINITY,
): number | null {
  const range = getOrderQuantityRange(policy, effectiveUpperBound);
  if (!range) return null;
  if (quantity <= range.min) return range.min;
  const up = Math.ceil(quantity / range.increment) * range.increment;
  return up <= range.max ? up : range.max;
}

/**
 * A typed or stepped quantity brought onto the range: never below the
 * minimum, never above the maximum, and down to a multiple of the increment.
 * For the quantity inputs, which commit a valid number rather than an error.
 */
export function snapOrderQuantity(quantity: number, range: OrderQuantityRange): number {
  if (!Number.isFinite(quantity)) return range.min;
  const down = Math.floor(quantity / range.increment) * range.increment;
  return Math.min(range.max, Math.max(range.min, down));
}

/**
 * Which sentence tells a shopper the rule: "Minimum order: 10", "Sold in packs
 * of 6" (minimum and pack the same), or "Minimum 12, in packs of 6". Null when
 * there is nothing to say. The maximum is told only when it is reached.
 */
export type OrderQuantityHint =
  | { kind: "minimum"; min: number }
  | { kind: "pack"; increment: number }
  | { kind: "minimumInPacks"; min: number; increment: number };

export function orderQuantityHint(policy: OrderQuantityPolicy): OrderQuantityHint | null {
  const { minOrderQuantity: min, quantityIncrement: increment } = policy;
  if (increment > 1 && min === increment) return { kind: "pack", increment };
  if (increment > 1) return { kind: "minimumInPacks", min, increment };
  if (min > 1) return { kind: "minimum", min };
  return null;
}
