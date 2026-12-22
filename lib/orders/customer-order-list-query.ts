import { sanitizeSearchString } from "@/lib/api/validate";
import { IN_FLIGHT_ORDER_STATUSES } from "@/lib/customers/overview-attention";
import { IN_PROGRESS_FILTER } from "./order-list-status";

/**
 * What the shopper's order list may ask of `GET /api/orders` beyond a page.
 *
 * The list's tabs are plain statuses except "In progress", which is not a
 * status at all: it is every order still on its way, the same set the account
 * overview calls in flight. Anything else is taken as a status as it always
 * was, so a caller that already sends one is unaffected.
 */

/** A search longer than this is a paste, not a lookup. */
export const ORDER_SEARCH_MAX_LENGTH = 80;

/** The `status` condition for a `status` query value; null when it asks for none. */
export function customerOrderStatusFilter(
  status: string | null | undefined,
): string | { $in: string[] } | null {
  const value = String(status ?? "").trim();
  if (!value || value === "all") return null;
  if (value === IN_PROGRESS_FILTER) return { $in: [...IN_FLIGHT_ORDER_STATUSES] };
  return value;
}

/**
 * The `$or` that finds orders by what the shopper remembers of them: part of
 * the order number, or part of a product's name. Case-insensitive, and the
 * text is escaped — it is typed by a person and goes into a regular expression.
 */
export function customerOrderSearchFilter(
  search: string | null | undefined,
): Array<Record<string, unknown>> | null {
  const text = String(search ?? "")
    .trim()
    .slice(0, ORDER_SEARCH_MAX_LENGTH);
  if (!text) return null;
  const pattern = new RegExp(sanitizeSearchString(text), "i");
  return [{ orderNumber: pattern }, { "items.name": pattern }];
}
