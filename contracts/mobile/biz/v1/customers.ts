/**
 * Customers: the people who buy from the store, as far as the operator may
 * see them; one customer's contact details, addresses and figures; and the
 * business's own notes about them.
 *
 * Who is a customer here, by workspace (`VIEW_ORDER_CUSTOMERS`):
 * - the store's administrators and its staff limited to nothing: the store's
 *   customers, as the website's Customers page lists them: every shopper
 *   account, and every guest the store keeps a customer record for (one per
 *   checkout email, made by their first guest order);
 * - a seller, their staff, and the store's staff limited to some sellers,
 *   locations or regions: the customers of the orders they can see, and, for
 *   those who may read the inbox, the signed-in customers who wrote to them.
 *   Their figures count those orders only: a seller never learns what a
 *   customer bought from another seller.
 * A customer out of reach answers 404, never 403.
 *
 * A customer's `id` is opaque: send back what you got. The same id is an
 * order's `customer.id` (orders.ts) and a conversation's `customerId`
 * (inbox.ts), and it filters GET /orders and GET /conversations
 * (`customerId`) to that customer's.
 *
 * Nothing here changes a customer's account: their contact details and
 * addresses are the store's and the customer's own, kept on the website by
 * the store's team. A seller's staff never change them anywhere. What the app
 * may write is a business note (`CustomerNote`), and, for the store's
 * administrators, a change to the customer's loyalty points
 * (`LoyaltyAdjustmentRequest`), as the website's Loyalty tab makes it.
 *
 * Session F3.
 */
import * as z from "zod";

import { ListQuery, Money, listOf } from "./common";
import { OrderAddress } from "./orders";

/**
 * - `account`: signs in to the store.
 * - `guest`: checked out without an account, known by the email they gave.
 */
export const CUSTOMER_KINDS = ["account", "guest"] as const;

/**
 * GET /customers: newest customers first, a page at a time. `search` is part
 * of a name, an email or a phone number; case does not matter.
 */
export const CustomerListQuery = ListQuery.extend({
  search: z.string().trim().min(1).max(100).optional(),
});
export type CustomerListQuery = z.infer<typeof CustomerListQuery>;

/** One customer, as the list shows them. */
export const CustomerListItem = z.object({
  id: z.string(),
  kind: z.enum(CUSTOMER_KINDS),
  /** Their account's name, else the name of their last checkout, else their email. */
  name: z.string(),
  email: z.string().optional(),
  phone: z.string().optional(),
  /** The picture an account holder set for themselves. */
  imageUrl: z.string().optional(),
  /**
   * Their orders this operator can see (abandoned checkouts are no orders):
   * for a seller, the orders with a consignment of theirs. The length of GET
   * /orders?customerId=.
   */
  orderCount: z.number().int(),
});
export type CustomerListItem = z.infer<typeof CustomerListItem>;

export const CustomerList = listOf(CustomerListItem);
export type CustomerList = z.infer<typeof CustomerList>;

/**
 * A customer's figures, worked out by the store from the orders this
 * operator can see, never from the customer's business elsewhere.
 */
export const CustomerSummary = z.object({
  /** Their orders this operator can see, cancelled ones included. */
  orderCount: z.number().int(),
  /**
   * What they paid, one amount per currency they paid in, largest first;
   * empty when they paid nothing yet. Counted as the website's customer
   * pages count it: orders paid (refunded ones too: the money came in
   * before it went back) or delivered, not cancelled. For a seller, what
   * their items in those orders came to, a cancelled consignment left out.
   * Never add the amounts up.
   */
  totalSpent: z.array(Money),
  /** When the first and the latest of those orders were placed. */
  firstOrderAt: z.string().optional(),
  lastOrderAt: z.string().optional(),
});
export type CustomerSummary = z.infer<typeof CustomerSummary>;

/** GET /customers/{id} */
export const CustomerDetail = z.object({
  id: z.string(),
  kind: z.enum(CUSTOMER_KINDS),
  name: z.string(),
  email: z.string().optional(),
  phone: z.string().optional(),
  imageUrl: z.string().optional(),
  /**
   * Where they have things delivered, as the order builder offers them: for
   * the store's operators the account's saved addresses (a guest's last
   * one); for everyone else the delivery address of their latest order this
   * operator can see. Empty when there is none.
   */
  addresses: z.array(OrderAddress),
  summary: CustomerSummary,
});
export type CustomerDetail = z.infer<typeof CustomerDetail>;

/** The longest note, in characters. */
export const CUSTOMER_NOTE_MAX_LENGTH = 2000;

/**
 * Who wrote a note: their name as it was then, and their part in the store
 * (the store's own word: `admin`, `staff`, or `vendor` for a seller).
 */
export const CustomerNoteAuthor = z.object({
  name: z.string(),
  role: z.enum(["admin", "staff", "vendor"]).optional(),
});
export type CustomerNoteAuthor = z.infer<typeof CustomerNoteAuthor>;

/**
 * A business note about a customer (`MANAGE_CUSTOMER_NOTES`, which reads and
 * writes them). Internal: the customer never sees it, nor does anybody
 * outside the business that wrote it. The store's team share the store's
 * notes; a seller and their staff share the seller's; the two never see each
 * other's. A note is kept as written: there is no editing or deleting it in
 * the app.
 */
export const CustomerNote = z.object({
  id: z.string(),
  body: z.string(),
  createdAt: z.string(),
  author: CustomerNoteAuthor,
});
export type CustomerNote = z.infer<typeof CustomerNote>;

/** GET /customers/{id}/notes: newest first, a page at a time. */
export const CustomerNotesQuery = ListQuery;
export type CustomerNotesQuery = z.infer<typeof CustomerNotesQuery>;

export const CustomerNoteList = listOf(CustomerNote);
export type CustomerNoteList = z.infer<typeof CustomerNoteList>;

/**
 * POST /customers/{id}/notes: a new note, answered with it (201). Send
 * `Idempotency-Key`: a retry with the same key answers the same note, and
 * never writes a second one.
 */
export const CustomerNoteRequest = z.object({
  body: z.string().trim().min(1).max(CUSTOMER_NOTE_MAX_LENGTH),
});
export type CustomerNoteRequest = z.infer<typeof CustomerNoteRequest>;

// ---------------------------------------------------------------------------
// Loyalty points
// ---------------------------------------------------------------------------

export const LOYALTY_TIERS = ["bronze", "silver", "gold", "platinum"] as const;

/**
 * One row of a customer's points history, newest first. `kind` is one of the
 * shopper contract's `LOYALTY_ENTRY_KINDS` (`earned_pending`, `released`,
 * `spent`, `adjusted`, …); show a neutral label for one you do not know.
 */
export const CustomerLoyaltyEntry = z.object({
  id: z.string(),
  kind: z.string(),
  /** Signed: negative took points away. */
  points: z.number().int(),
  /** `pending` waits for delivery and the return window; `available` can be spent. */
  state: z.enum(["pending", "available"]),
  createdAt: z.string(),
  orderNumber: z.string().optional(),
  /** The reason the store's team wrote, on a change made by hand. */
  note: z.string().optional(),
});
export type CustomerLoyaltyEntry = z.infer<typeof CustomerLoyaltyEntry>;

/**
 * GET /customers/{id}/loyalty: a customer's points, as the website's Loyalty
 * tab shows them. The store's operators who may see customers
 * (`VIEW_LOYALTY`), in the platform workspace, while the store runs the
 * program (`Config.features.loyalty`; off: 404). A guest has no points: 404.
 */
export const CustomerLoyalty = z.object({
  /** Points they can spend now. */
  available: z.number().int(),
  /** Earned, and waiting for delivery and the return window. */
  pending: z.number().int(),
  /** Owed after a refund took back points already spent. */
  debt: z.number().int(),
  tier: z.enum(LOYALTY_TIERS),
  /** The points that decide the tier: those earned in the tier window. */
  tierPoints: z.number().int(),
  /** The tier above, with the points still to earn for it; null at the top. */
  nextTier: z.object({ tier: z.enum(LOYALTY_TIERS), pointsNeeded: z.number().int() }).nullable(),
  /** The latest rows of the history, newest first (at most 30). */
  history: z.array(CustomerLoyaltyEntry),
  /** Whether this operator may change the points (`ADJUST_LOYALTY`). */
  canAdjust: z.boolean(),
});
export type CustomerLoyalty = z.infer<typeof CustomerLoyalty>;

/**
 * POST /customers/{id}/loyalty: give points or take them back by hand, as a
 * ledger entry with a reason and the operator who made it (`ADJUST_LOYALTY`),
 * answered with the customer's points afterwards. Send `Idempotency-Key`: a
 * retry with the same key changes the balance once.
 *
 * Refusals: 400 VALIDATION_ERROR `NOT_ENOUGH_POINTS` (`errors.points`) when
 * more is taken back than the customer can spend.
 */
export const LoyaltyAdjustmentRequest = z.object({
  /** Signed, never 0: positive gives points, negative takes them back. */
  points: z
    .number()
    .int()
    .min(-10_000_000)
    .max(10_000_000)
    .refine((points) => points !== 0, "Enter a number of points other than 0"),
  /** Why, kept on the ledger row for the next person who reads it. */
  reason: z.string().trim().min(3).max(500),
  /**
   * Whether the change also moves the points that decide the tier: a
   * correction of points an order should have earned should; goodwill
   * points should not promote anyone.
   */
  countsTowardTier: z.boolean().default(false),
});
export type LoyaltyAdjustmentRequest = z.infer<typeof LoyaltyAdjustmentRequest>;

export const LOYALTY_ADJUSTMENT_REASONS = ["NOT_ENOUGH_POINTS"] as const;
