/**
 * Single source of truth for "can this be bought right now, and how many?".
 *
 * Comparing `product.stock` directly is wrong for two kinds of product:
 *
 *   - **Digital products.** A download has unlimited copies, and the product
 *     form deliberately hides the Inventory card for them — so `stock` stays 0
 *     forever and every naive `stock > 0` check reports "out of stock".
 *   - **Products with "Track quantity" off.** The merchant has said the number
 *     is not a limit.
 *
 * A third case keeps selling past zero instead of blocking the sale:
 * **"Continue selling when out of stock"** — stock still moves (and may go
 * negative, which an inventory reconcile corrects), the buyer is just never
 * turned away.
 *
 * Every buy box, cart guard, card badge and inventory write reads these helpers
 * rather than `stock` so the two admin switches and the storefront can never
 * disagree. Digital is folded in here (not only normalized on write) so
 * products saved before the flag existed behave correctly with no migration.
 */

import {
  ORDER_QUANTITY_CAP,
  getOrderQuantityRange,
  resolveOrderQuantityPolicy,
  type OrderQuantityPolicySource,
} from "@/lib/products/order-quantity-policy";

export type StockPolicySource = {
  shipping?: { isPhysicalProduct?: boolean } | null;
  inventory?: {
    tracked?: boolean;
    continueSellingWhenOutOfStock?: boolean;
  } | null;
};

/**
 * Units of a single product one order may take when stock isn't the limit.
 * Matches the pre-order cap in the product detail buy box, and the cart's
 * per-line cap: one technical limit on every channel (see
 * lib/products/order-quantity-policy.ts).
 */
export const UNTRACKED_PURCHASE_CAP = ORDER_QUANTITY_CAP;

/** Digital/service product — nothing ships, so nothing runs out. */
export function isDigitalProduct(product: StockPolicySource | null | undefined) {
  return product?.shipping?.isPhysicalProduct === false;
}

/** False when `stock` carries no meaning for this product. */
export function productTracksStock(
  product: StockPolicySource | null | undefined,
) {
  if (isDigitalProduct(product)) return false;
  return product?.inventory?.tracked !== false;
}

/** True when a sale must never be blocked by the stock on hand. */
export function productAllowsOversell(
  product: StockPolicySource | null | undefined,
) {
  if (!productTracksStock(product)) return true;
  return product?.inventory?.continueSellingWhenOutOfStock === true;
}

/**
 * How many units the buyer may still add to the cart. `stock` is the relevant
 * count for the selection (variant stock when a variant is chosen, otherwise
 * the product's).
 */
export function getPurchasableQuantity(
  product: StockPolicySource | null | undefined,
  stock: number | null | undefined,
) {
  if (productAllowsOversell(product)) return UNTRACKED_PURCHASE_CAP;
  const available = Number(stock);
  return Number.isFinite(available) ? Math.max(0, available) : 0;
}

/**
 * Whether any unit is left to sell — the raw availability every channel
 * shares, POS and the back office included. The storefront's own "in stock"
 * also asks the merchant's minimum order quantity: {@link isProductOrderable}.
 */
export function isProductAvailable(
  product: StockPolicySource | null | undefined,
  stock: number | null | undefined,
) {
  return getPurchasableQuantity(product, stock) > 0;
}

/**
 * Storefront "in stock" / "out of stock": available, and enough of it to buy
 * the merchant's minimum order quantity (lib/products/order-quantity-policy.ts).
 * A shelf of 3 under a minimum of 6 is out of stock to a shopper, not "3
 * left". A quote-priced product is never held to a catalogue rule. Kept out
 * of {@link getPurchasableQuantity} on purpose: POS and return exchanges read
 * that one, and the rule does not bind them.
 */
export function isProductOrderable(
  product: (StockPolicySource & OrderQuantityPolicySource & { priceOnRequest?: boolean | null }) | null | undefined,
  stock: number | null | undefined,
) {
  if (!isProductAvailable(product, stock)) return false;
  if (product?.priceOnRequest === true) return true;
  return (
    getOrderQuantityRange(
      resolveOrderQuantityPolicy(product),
      getPurchasableQuantity(product, stock),
    ) !== null
  );
}

/**
 * Whether some selection of the product can be bought: {@link isProductOrderable}
 * asked of every variant, not of their total. A rule judges each cart line on
 * its own, so two variants never pool their units to reach a minimum — red 4
 * and blue 4 under a minimum of 6 is 8 on the shelf and nothing to buy. A
 * product without variants is asked of its own stock.
 *
 * Listings only show what they were given: a `variants` array whose rows carry
 * no stock says nothing about them, so it falls back to the product's total.
 * Narrows, never widens, the product-level answer — the total is a ceiling on
 * every variant — and MINIMUM_ON_SHELF_EXPR below is its Mongo form.
 */
export function hasOrderableSelection(
  product:
    | (StockPolicySource &
        OrderQuantityPolicySource & {
          priceOnRequest?: boolean | null;
          stock?: number | null;
          variants?: ReadonlyArray<{ stock?: number | null }> | null;
        })
    | null
    | undefined,
) {
  if (!isProductOrderable(product, product?.stock)) return false;
  const variants = product?.variants;
  if (!variants || variants.length === 0) return true;
  if (!variants.every((variant) => typeof variant?.stock === "number")) return true;
  return variants.some((variant) => isProductOrderable(product, variant.stock));
}

/**
 * The stock arm of the storefront's availability: units on the shelf, and at
 * least the minimum order quantity of them (1 without a rule), unless the
 * product is sold by quote. Every other arm sells without a stock limit, and
 * the cap (999) is above any minimum a product may save, so only this arm
 * asks the rule.
 *
 * "On the shelf" is the fullest variant's stock for a product with variants
 * ({@link hasOrderableSelection}), else the product's own: `$max` over
 * `variants.stock` is null with no variants (missing or empty), and `$ifNull`
 * then falls to `stock`.
 */
const MINIMUM_ON_SHELF_EXPR = {
  $or: [
    { $eq: ["$priceOnRequest", true] },
    {
      $gte: [
        { $ifNull: [{ $max: "$variants.stock" }, { $ifNull: ["$stock", 0] }] },
        { $ifNull: ["$orderQuantityPolicy.minOrderQuantity", 1] },
      ],
    },
  ],
};

/**
 * MongoDB equivalent of {@link isProductOrderable} for the storefront's
 * `?inStock=true` filter, its availability facet and the strips that hide or
 * sink what is sold out. Must stay in step with the helpers above — a product
 * the filter hides but the buy box would sell (or vice versa) is a bug.
 *
 * The stock arm keeps its plain `stock > 0` beside the `$expr` so an index on
 * `stock` still narrows the scan.
 */
export const AVAILABLE_STOCK_QUERY = {
  $or: [
    { stock: { $gt: 0 }, $expr: MINIMUM_ON_SHELF_EXPR },
    { "shipping.isPhysicalProduct": false },
    { "inventory.tracked": false },
    { "inventory.continueSellingWhenOutOfStock": true },
  ],
};

/**
 * The exact complement of {@link AVAILABLE_STOCK_QUERY}, so the two partitions
 * always sum to the unfiltered catalogue with nothing counted twice.
 */
export const UNAVAILABLE_STOCK_QUERY = { $nor: [AVAILABLE_STOCK_QUERY] };

/**
 * A copy of `query` narrowed to one stock partition. `$and` rather than a
 * top-level key because the caller's query may already carry its own `$or`
 * (a search clause, a vendor scope) that a bare merge would clobber.
 */
export function withStockConstraint(
  query: Record<string, unknown>,
  constraint: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...query,
    $and: [...((query.$and as Record<string, unknown>[]) || []), constraint],
  };
}

/**
 * Aggregation-expression twin of {@link AVAILABLE_STOCK_QUERY}, for the one
 * thing a query document cannot do: order by availability. `$sort` needs a
 * field, and "is this buyable" is a condition over four of them — so a pipeline
 * computes it with this and sorts on the result.
 *
 * Must stay in step with the query above and with the helpers at the top of
 * this file. `$ifNull` guards the one real difference between the two dialects:
 * the query operator `{ stock: { $gt: 0 } }` skips a document whose `stock` is
 * missing, while the aggregation `$gt` would compare `null` against `0` by BSON
 * type order instead.
 */
export const AVAILABLE_STOCK_EXPR = {
  $or: [
    { $and: [{ $gt: [{ $ifNull: ["$stock", 0] }, 0] }, MINIMUM_ON_SHELF_EXPR] },
    { $eq: ["$shipping.isPhysicalProduct", false] },
    { $eq: ["$inventory.tracked", false] },
    { $eq: ["$inventory.continueSellingWhenOutOfStock", true] },
  ],
};
