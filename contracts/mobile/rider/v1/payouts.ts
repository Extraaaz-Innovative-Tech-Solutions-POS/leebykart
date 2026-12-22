import * as z from "zod";
import { ListQuery, listOf } from "./common";

/**
 * A rider's payouts (module spec §9): the store pays them out of their
 * earnings. They can ask for one in the app, above the store's minimum and
 * one at a time, and cancel a request that has not been taken up. The store
 * sends the money itself and records how, so a paid payout names the method
 * and the reference of what was sent.
 */
export const PAYOUT_STATUSES = ["requested", "pending", "paid", "failed", "cancelled"] as const;
export const PayoutStatus = z.enum(PAYOUT_STATUSES);

export const PAYOUT_METHODS = ["cash", "bank_transfer", "mobile_wallet", "netted"] as const;
export const PayoutMethod = z.enum(PAYOUT_METHODS);

export const Payout = z.object({
  id: z.string(),
  /** `RP-000123`, the number on the receipt. */
  number: z.string(),
  amount: z.number(),
  currency: z.string(),
  status: PayoutStatus,
  /** How it was paid: `netted` is taken out of cash handed in. */
  method: PayoutMethod.optional(),
  /** The transaction id or receipt number the store recorded. */
  reference: z.string().optional(),
  note: z.string().optional(),
  requestedAt: z.string().optional(),
  paidAt: z.string().optional(),
  createdAt: z.string(),
  history: z.array(z.object({ at: z.string(), status: PayoutStatus })),
});
export type Payout = z.infer<typeof Payout>;

export const PayoutListQuery = ListQuery.extend({ status: PayoutStatus.optional() });
export type PayoutListQuery = z.infer<typeof PayoutListQuery>;
export const PayoutList = listOf(Payout);

/** POST /payouts. Left out, `amount` is everything available. */
export const RequestPayoutRequest = z.object({
  amount: z.number().positive().optional(),
  note: z.string().trim().max(500).optional(),
});
export type RequestPayoutRequest = z.infer<typeof RequestPayoutRequest>;

export const PAYOUT_REASONS = [
  /** The store does not take payout requests. */
  "PAYOUT_REQUESTS_OFF",
  /** The rider already has a request waiting. */
  "PAYOUT_REQUEST_OPEN",
  /** The payout is no longer in a state where that can be done (the store took it up first). */
  "PAYOUT_CHANGED",
] as const;
