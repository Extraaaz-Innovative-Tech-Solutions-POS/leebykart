/**
 * The shopper's loyalty points (the website's /account/points): what they can
 * spend, what waits to be released, what they owe, the store's rules for them,
 * and what moved them lately.
 *
 * GET /me/loyalty is the balance and the rules; GET /me/loyalty/history the
 * list, newest first. Points are spent at checkout (`CheckoutLoyalty`, the
 * quote's `loyalty`); this only shows them.
 *
 * `enabled` false: the store has loyalty switched off (Settings → Loyalty), so
 * nobody earns or spends points. Show nothing of it then.
 *
 * `kind` is one of `LOYALTY_ENTRY_KINDS`; the app shows its own words for the
 * ones it knows and a neutral label for any other.
 */
import * as z from "zod";

import { ListQuery, Money, listOf } from "./common";

export const LOYALTY_TIERS = ["bronze", "silver", "gold", "platinum"] as const;

/** The store's rules for earning and spending points. */
export const LoyaltyRules = z.object({
  /** Whether points can be spent at checkout. Earning goes on either way. */
  redeemEnabled: z.boolean(),
  /** What one point takes off an order. */
  pointValue: Money,
  /** The most of an order's goods points can pay for, in percent. */
  maxPercent: z.number(),
  /** The fewest points that can be spent on one order; 0 for no minimum. */
  minPoints: z.number().int(),
  /** One point is earned for each of this much spent. */
  spendPerPoint: Money,
});
export type LoyaltyRules = z.infer<typeof LoyaltyRules>;

/** The tier above the shopper's own, with the points still to earn for it. */
export const LoyaltyNextTier = z.object({
  tier: z.enum(LOYALTY_TIERS),
  pointsNeeded: z.number().int(),
});
export type LoyaltyNextTier = z.infer<typeof LoyaltyNextTier>;

/** Points that end on one day. */
export const LoyaltyExpiring = z.object({
  points: z.number().int(),
  /** ISO timestamp of the first of them. */
  expiresAt: z.string(),
});
export type LoyaltyExpiring = z.infer<typeof LoyaltyExpiring>;

/** GET /me/loyalty */
export const Loyalty = z.object({
  enabled: z.boolean(),
  tier: z.enum(LOYALTY_TIERS),
  /**
   * The points earned within the last `tierWindowMonths` months, which decide
   * the tier. Older points no longer count, so this can fall.
   */
  tierPoints: z.number().int().optional(),
  /** The tier above this one; null at the top. */
  nextTier: LoyaltyNextTier.nullable().optional(),
  /** Months back the tier counts earned points. */
  tierWindowMonths: z.number().int().optional(),
  /** Extra points this tier earns on every order, in percent; 0 when it earns none. */
  earnBonusPercent: z.number().optional(),
  /**
   * The points that end soonest, lots ending the same day together; null when
   * nothing the shopper holds has an end date (the store's expiry is off, or the
   * points were there before it was turned on).
   */
  expiring: LoyaltyExpiring.nullable().optional(),
  /** Points they can spend now. */
  available: z.number().int(),
  /** Earned, and waiting for delivery and the return window. */
  pending: z.number().int(),
  /** Owed after a refund took back points already spent; they cannot spend any until it is paid off. */
  debt: z.number().int(),
  rules: LoyaltyRules,
});
export type Loyalty = z.infer<typeof Loyalty>;

/** What a row of the history was (`LoyaltyEntry.kind`). */
export const LOYALTY_ENTRY_KINDS = [
  /** Earned on an order, waiting for delivery and the return window. */
  "earned_pending",
  /** Released: now available to spend. */
  "released",
  /** Taken back for a refund. */
  "taken_back",
  /** A referral reward. */
  "referral",
  /** Changed by the store. */
  "adjusted",
  /** The balance carried over when points could first be spent. */
  "carried_over",
  /** Spent on an order. */
  "spent",
  /** Given back: the order it was spent on was never paid. */
  "given_back",
  /** Given back with a refund. */
  "restored",
  /** Ended: the points were not spent in time. */
  "expired",
] as const;

/** GET /me/loyalty/history. Newest first. */
export const LoyaltyHistoryQuery = ListQuery;
export type LoyaltyHistoryQuery = z.infer<typeof LoyaltyHistoryQuery>;

export const LoyaltyEntry = z.object({
  id: z.string(),
  /** One of `LOYALTY_ENTRY_KINDS`. */
  kind: z.string(),
  /** Signed: negative took points away. */
  points: z.number().int(),
  /** `pending` waits to be released; `available` can be spent (or no longer can). */
  state: z.enum(["pending", "available"]),
  createdAt: z.string(),
  /** The order it belongs to, when it belongs to one. */
  orderNumber: z.string().optional(),
});
export type LoyaltyEntry = z.infer<typeof LoyaltyEntry>;

export const LoyaltyHistory = listOf(LoyaltyEntry);
export type LoyaltyHistory = z.infer<typeof LoyaltyHistory>;
