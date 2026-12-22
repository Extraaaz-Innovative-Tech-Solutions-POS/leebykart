/**
 * The affiliate program (the website's /account/affiliate and the admin's
 * own affiliate detail): applying, the shopper's codes and links, and their
 * own commission and payout history. There is no cookie in the app, so the
 * only way an affiliate's link reaches a sale here is the code itself,
 * either typed at checkout (`CheckoutQuoteRequest.attributionCode`, see
 * checkout.ts) or applied as the affiliate's own coupon.
 *
 * `GET /affiliate/me` answers `status: "none"` for a shopper who never
 * applied; everything else needs a real `Affiliate` row and is reached
 * through `affiliate`.
 */
import * as z from "zod";

import { ListQuery, Money, listOf } from "./common";

/** How an applicant says they promote. */
export const AFFILIATE_CHANNEL_TYPES = [
  "website",
  "youtube",
  "facebook",
  "instagram",
  "tiktok",
  "other",
] as const;
export const AffiliateChannelType = z.enum(AFFILIATE_CHANNEL_TYPES);
export type AffiliateChannelType = z.infer<typeof AffiliateChannelType>;

/** Where the applicant's audience falls; no exact size is asked for. */
export const AFFILIATE_AUDIENCE_RANGES = [
  "under_1k",
  "1k_10k",
  "10k_100k",
  "100k_1m",
  "over_1m",
] as const;
export const AffiliateAudienceRange = z.enum(AFFILIATE_AUDIENCE_RANGES);
export type AffiliateAudienceRange = z.infer<typeof AffiliateAudienceRange>;

export const AFFILIATE_STATUSES = [
  "none",
  "pending",
  "approved",
  "rejected",
  "suspended",
  "banned",
] as const;
export const AffiliateStatus = z.enum(AFFILIATE_STATUSES);
export type AffiliateStatus = z.infer<typeof AffiliateStatus>;

export const AffiliateChannel = z.object({
  type: AffiliateChannelType,
  url: z.string(),
});
export type AffiliateChannel = z.infer<typeof AffiliateChannel>;

/** One of the affiliate's codes: their main one, or a campaign code. */
export const AffiliateCode = z.object({
  id: z.string(),
  code: z.string(),
  /** Set on a campaign code; the main code has none. */
  label: z.string().optional(),
  status: z.enum(["active", "disabled"]),
  /** Opens `/r/{code}` — the website's own share link, the app has nothing shorter. */
  shareLink: z.string(),
  isMain: z.boolean(),
  createdAt: z.string().optional(),
});
export type AffiliateCode = z.infer<typeof AffiliateCode>;

/** The affiliate's own personal discount code (P4-1), if they made one. */
export const AffiliateOwnCoupon = z.object({
  code: z.string(),
  percent: z.number(),
  status: z.enum(["active", "disabled"]),
});
export type AffiliateOwnCoupon = z.infer<typeof AffiliateOwnCoupon>;

/** `GET /affiliate/me`'s three running totals, in the store's own currency. */
export const AffiliateTotals = z.object({
  pending: Money,
  approved: Money,
  paid: Money,
});
export type AffiliateTotals = z.infer<typeof AffiliateTotals>;

/**
 * GET /affiliate/me: the caller's own affiliate state, codes, links and
 * totals — never anyone else's. A shopper who never applied gets `status:
 * "none"` and nothing else but `programOpen`.
 */
export const AffiliateMe = z.object({
  status: AffiliateStatus,
  /** Whether the program is on and taking new applicants right now. */
  programOpen: z.boolean(),
  affiliate: z
    .object({
      id: z.string(),
      group: z.enum(["standard", "coupon_site"]),
      channels: z.array(AffiliateChannel),
      audienceRange: AffiliateAudienceRange.optional(),
      country: z.string().optional(),
      /** Set once rejected, with the admin's own note, if they left one. */
      reviewNote: z.string().optional(),
      createdAt: z.string(),
    })
    .optional(),
  /** Empty for `status: "none"`, and for a pending applicant (not approved yet). */
  codes: z.array(AffiliateCode),
  maxCampaignCodes: z.number(),
  /** Left out while `affiliateCoupon` is off, or the affiliate has not made one. */
  coupon: AffiliateOwnCoupon.optional(),
  /** Left out for `status: "none"`. */
  totals: AffiliateTotals.optional(),
});
export type AffiliateMe = z.infer<typeof AffiliateMe>;

/**
 * POST /affiliate/application: apply, or re-apply after a stale rejection
 * (the website's own cooldown and one-row-per-person rules apply the same
 * way). Refused with `PROGRAM_CLOSED`, `ALREADY_APPLIED` or `COOLDOWN` —
 * see `AFFILIATE_REASONS`.
 */
export const AffiliateApplicationRequest = z.object({
  channels: z.array(AffiliateChannel).min(1).max(10),
  audienceRange: AffiliateAudienceRange,
  plan: z.string().trim().min(1).max(1000),
  /** ISO 3166-1 alpha-2. */
  country: z.string().trim().length(2),
  termsAccepted: z.literal(true),
  disclosurePromise: z.literal(true),
});
export type AffiliateApplicationRequest = z.infer<typeof AffiliateApplicationRequest>;

export const AffiliateApplicationResult = z.object({
  status: AffiliateStatus,
});
export type AffiliateApplicationResult = z.infer<typeof AffiliateApplicationResult>;

/**
 * `reason` values of the affiliate endpoints, next to the error `code`:
 * - 409 CONFLICT: PROGRAM_CLOSED, ALREADY_APPLIED, COOLDOWN (`details.retryAt`).
 */
export const AFFILIATE_REASONS = ["PROGRAM_CLOSED", "ALREADY_APPLIED", "COOLDOWN"] as const;
export const AffiliateReason = z.enum(AFFILIATE_REASONS);
export type AffiliateReason = z.infer<typeof AffiliateReason>;

export const AffiliateCooldownDetails = z.object({
  retryAt: z.string(),
});
export type AffiliateCooldownDetails = z.infer<typeof AffiliateCooldownDetails>;

export const AFFILIATE_COMMISSION_STATUSES = [
  "pending",
  "approved",
  "paid",
  "reversed",
  "rejected",
] as const;

/**
 * One row of the affiliate's own commission history. Never a buyer's name,
 * email or address, and never the order's own id: `orderLast4` is all this
 * endpoint names of it, the same restraint the website's own dashboard
 * keeps, because the order is someone else's, not the affiliate's.
 */
export const AffiliateCommissionEntry = z.object({
  id: z.string(),
  orderLast4: z.string(),
  amount: Money,
  status: z.enum(AFFILIATE_COMMISSION_STATUSES),
  holdUntil: z.string().optional(),
  createdAt: z.string(),
});
export type AffiliateCommissionEntry = z.infer<typeof AffiliateCommissionEntry>;

/** GET /affiliate/commissions. Newest first. */
export const AffiliateCommissionHistoryQuery = ListQuery;
export type AffiliateCommissionHistoryQuery = z.infer<typeof AffiliateCommissionHistoryQuery>;
export const AffiliateCommissionHistory = listOf(AffiliateCommissionEntry);
export type AffiliateCommissionHistory = z.infer<typeof AffiliateCommissionHistory>;

export const AFFILIATE_PAYOUT_STATUSES = [
  "draft",
  "processing",
  "paid",
  "failed",
  "cancelled",
  "returned",
] as const;

/** One row of the affiliate's own payout history. */
export const AffiliatePayoutEntry = z.object({
  id: z.string(),
  amount: Money,
  /** A credit-payout bonus (`creditBonusPercent`), left out when there is none. */
  bonusAmount: Money.optional(),
  method: z.string().optional(),
  status: z.enum(AFFILIATE_PAYOUT_STATUSES),
  paidAt: z.string().optional(),
  periodEnd: z.string().optional(),
  createdAt: z.string(),
});
export type AffiliatePayoutEntry = z.infer<typeof AffiliatePayoutEntry>;

/** GET /affiliate/payouts. Newest first. */
export const AffiliatePayoutHistoryQuery = ListQuery;
export type AffiliatePayoutHistoryQuery = z.infer<typeof AffiliatePayoutHistoryQuery>;
export const AffiliatePayoutHistory = listOf(AffiliatePayoutEntry);
export type AffiliatePayoutHistory = z.infer<typeof AffiliatePayoutHistory>;
