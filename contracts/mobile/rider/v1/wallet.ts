import * as z from "zod";
import { ListQuery, listOf } from "./common";
import { Payout } from "./payouts";

/** A way to pay a top-up: one of the store's gateways. */
export const TopUpGateway = z.object({
  /** Like `paymate`, `bkash`, `stripe`. */
  id: z.string(),
  /** The gateway's own name, like "PayMate". */
  name: z.string(),
  /**
   * Paid by approving a prompt on the phone (MTN MoMo, ioTec): ask for the
   * number to pay from and send it as `phone`. No page opens.
   */
  approveOnPhone: z.boolean(),
});
export type TopUpGateway = z.infer<typeof TopUpGateway>;

export const Wallet = z.object({
  /** What the store owes the rider. */
  earnings: z.number(),
  /** What the rider owes the store. */
  cashHeld: z.number(),
  /** Earnings less cash held: the rider's net position. */
  net: z.number(),
  /** The most cash the rider may hold before cash-on-delivery jobs stop; 0 means no limit. */
  cashLimit: z.number(),
  currency: z.string(),
  today: z.object({ earned: z.number(), cashCollected: z.number(), cashHandedIn: z.number() }),
  thisWeek: z.object({ earned: z.number() }),
  /** The payout request waiting for the store, if there is one. */
  openPayout: Payout.optional(),
  /**
   * Payout requests (Settings → Rider pay): whether the store takes them from
   * the app (off: hide the button, `POST /payouts` answers `PAYOUT_REQUESTS_OFF`),
   * the least one may be (0 means no minimum), and what can be asked for now:
   * earnings not already in a payout, in `currency`.
   */
  payoutRequests: z.object({
    enabled: z.boolean(),
    minimum: z.number(),
    available: z.number(),
  }),
  /**
   * The methods a payout account can be set up for: send one as `method` to
   * `PUT /me/payout-account`. The store pays by cash too, which needs no account.
   */
  payoutAccountMethods: z.array(z.enum(["bank_transfer", "mobile_wallet"])),
  /**
   * The one figure the app shows: earnings less cash held (positive: the store
   * owes the rider; negative: the rider owes the store). Same as `net`.
   */
  balance: z.number().optional(),
  /** The least the balance may be before new offers stop; may be negative ("you may owe up to 5000"). */
  minimumBalance: z.number().optional(),
  /** The balance is under `minimumBalance`: the rider keeps the jobs they hold and gets no new offers. */
  jobsPaused: z.boolean().optional(),
  /** What a top-up must add to bring the balance back to the minimum. Left out when jobs are not paused. */
  topUpToResume: z.number().optional(),
  /** The next scheduled payout: the day (store time, like 2026-10-28) and the least a balance must be to be paid. */
  nextPayout: z.object({ date: z.string(), minimum: z.number() }).optional(),
  /** Top-ups from the app (Settings → Rider pay → Wallet). Left out, or `enabled` false: hide the button. */
  topUps: z
    .object({
      enabled: z.boolean(),
      presets: z.array(z.number()),
      minimum: z.number(),
      /** The most one top-up may be; 0 means no maximum. */
      maximum: z.number(),
      /**
       * The ways to pay, in the store's order: send one's `id` as `gateway`.
       * Left out by a server from before the choice, which takes the first.
       */
      gateways: z.array(TopUpGateway).optional(),
    })
    .optional(),
});
export type Wallet = z.infer<typeof Wallet>;

export const WALLET_ENTRY_TYPES = [
  "delivery_pay",
  "attempt_pay",
  "return_pay",
  "tip",
  "bonus",
  "salary",
  "deduction",
  "cash_collected",
  "cash_handed_in",
  "shortage_written_off",
  "payout",
  "payout_reversed",
  /** The rider paid money in online (`POST /wallet/top-ups`), or the store recorded one. */
  "top_up",
  "top_up_reversed",
  /** The store's fee for a delivered job. */
  "commission",
  /** The store made up a minimum guarantee. */
  "guarantee_top_up",
] as const;
export const WalletEntryType = z.enum(WALLET_ENTRY_TYPES);

export const WalletEntry = z.object({
  id: z.string(),
  type: WalletEntryType,
  amount: z.number(),
  currency: z.string(),
  earningsDelta: z.number(),
  cashHeldDelta: z.number(),
  jobId: z.string().optional(),
  handoverId: z.string().optional(),
  note: z.string().optional(),
  createdAt: z.string(),
});
export type WalletEntry = z.infer<typeof WalletEntry>;

export const WalletEntryListQuery = ListQuery.extend({
  type: WalletEntryType.optional(),
  /** Days, like 2026-10-01: the statement from the start of this day, to the end of `to`, in the store's time zone. */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type WalletEntryListQuery = z.infer<typeof WalletEntryListQuery>;
export const WalletEntryList = listOf(WalletEntry);

export const TOP_UP_STATUSES = ["pending", "paid", "failed", "refunded"] as const;
export const TopUpStatus = z.enum(TOP_UP_STATUSES);

/** POST /wallet/top-ups: start paying money in. Within the store's `topUps` minimum and maximum. */
export const StartTopUpRequest = z.object({
  amount: z.number().positive(),
  /** One of the wallet's `topUps.gateways`; left out, the first. */
  gateway: z.string().trim().min(1).max(32).optional(),
  /** The mobile money number to pay from, for a gateway that `approveOnPhone`; left out, the account's own. */
  phone: z.string().trim().min(6).max(32).optional(),
});
export type StartTopUpRequest = z.infer<typeof StartTopUpRequest>;

/**
 * The answer: open `checkoutUrl` in a browser session, then read
 * `GET /wallet/top-ups/{id}` when it returns. With `approveOnPhone` there is
 * no page: the rider approves the prompt on their phone while the app reads
 * the top-up until it is no longer pending (`checkoutUrl` is then only the
 * store's return page, for an app from before the field).
 */
export const TopUpStart = z.object({ id: z.string(), checkoutUrl: z.string(), approveOnPhone: z.boolean().optional() });
export type TopUpStart = z.infer<typeof TopUpStart>;

/** GET /wallet/top-ups/{id}: where the payment stands. The wallet changes only once `status` is `paid`. */
export const TopUp = z.object({
  id: z.string(),
  amount: z.number(),
  currency: z.string(),
  status: TopUpStatus,
  createdAt: z.string(),
  paidAt: z.string().optional(),
});
export type TopUp = z.infer<typeof TopUp>;
