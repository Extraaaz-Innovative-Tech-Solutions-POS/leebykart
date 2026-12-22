/**
 * The store's affiliate program: the affiliates and their applications, one
 * affiliate with their codes and figures, and the store's decision on them.
 *
 * The store's administrators only, in the platform workspace: reading needs
 * `VIEW_AFFILIATES`, a decision `REVIEW_AFFILIATES` (the website's View and
 * Manage affiliates). A decision does everything the website's does: an
 * approval mints the affiliate's main code, the affiliate is told of an
 * approval, a rejection and a suspension, and each is in the activity log.
 * Banning an affiliate, their rate, group, coupon and payouts stay on the
 * website (`Config.store.dashboardUrl`).
 *
 * A store that does not run the program answers 404 (`Config.features.affiliates`).
 */
import * as z from "zod";

import { ListQuery, Money, listOf } from "./common";

/**
 * - `pending`: applied, waiting for a decision.
 * - `approved`: earning on their links.
 * - `rejected`: not taken; they may apply again later.
 * - `suspended`: on hold; their links earn nothing until reinstated.
 * - `banned`: out of the program until an admin reinstates them.
 */
export const AFFILIATE_STATUSES = ["pending", "approved", "rejected", "suspended", "banned"] as const;
export const AffiliateStatus = z.enum(AFFILIATE_STATUSES);
export type AffiliateStatus = z.infer<typeof AffiliateStatus>;

/**
 * GET /affiliates: newest first, a page at a time. `status` narrows the list
 * (`pending` is the applications waiting); `search` is part of a name or an
 * email, case not minded.
 */
export const AffiliateListQuery = ListQuery.extend({
  status: AffiliateStatus.optional(),
  search: z.string().trim().min(1).max(100).optional(),
});
export type AffiliateListQuery = z.infer<typeof AffiliateListQuery>;

/** What an affiliate's links have earned, in the store's currency. */
export const AffiliateTotals = z.object({
  /** Commissions waiting out their hold. */
  pending: Money,
  /** Commissions ready for a payout. */
  approved: Money,
  paid: Money,
});
export type AffiliateTotals = z.infer<typeof AffiliateTotals>;

/** An affiliate as the list shows them. */
export const AffiliateListItem = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().optional(),
  status: AffiliateStatus,
  /** Their main code, once approved. */
  code: z.string().optional(),
  /** Orders their links and coupon brought in. */
  orders: z.number().int(),
  totals: AffiliateTotals,
  /** When they applied (ISO 8601). */
  joinedAt: z.string(),
});
export type AffiliateListItem = z.infer<typeof AffiliateListItem>;

export const AffiliateList = listOf(AffiliateListItem);
export type AffiliateList = z.infer<typeof AffiliateList>;

/** Where an applicant promotes: `website`, `youtube`, `facebook`, `instagram`, `tiktok`, `other`, or a type the store added. */
export const AffiliateChannel = z.object({
  type: z.string(),
  url: z.string(),
});
export type AffiliateChannel = z.infer<typeof AffiliateChannel>;

/** One of the affiliate's codes: their main one, or a campaign code. */
export const AffiliateCodeItem = z.object({
  id: z.string(),
  code: z.string(),
  /** Set on a campaign code. */
  label: z.string().optional(),
  /** `active` or `disabled`. */
  status: z.string(),
  createdAt: z.string(),
});
export type AffiliateCodeItem = z.infer<typeof AffiliateCodeItem>;

/**
 * What a decision does to an affiliate now:
 * - `approve`, `reject`: an application waiting (`pending`). A rejection
 *   needs a `note`, which the applicant is told.
 * - `suspend`: an approved affiliate; their links stop earning.
 * - `reinstate`: a suspended or banned affiliate, back to approved.
 */
export const AFFILIATE_DECISIONS = ["approve", "reject", "suspend", "reinstate"] as const;
export const AffiliateDecision = z.enum(AFFILIATE_DECISIONS);
export type AffiliateDecision = z.infer<typeof AffiliateDecision>;

/** GET /affiliates/{id}, and the affiliate a decision answers with. */
export const AffiliateDetail = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().optional(),
  status: AffiliateStatus,
  /** `standard`, or `coupon_site` (a coupon or deal site). */
  group: z.string(),
  /** Their own commission rate in percent, in place of the program's; absent, the program's. */
  customRate: z.number().optional(),
  application: z.object({
    channels: z.array(AffiliateChannel),
    /** How they said they would promote the store. */
    plan: z.string().optional(),
    /** ISO 3166-1 alpha-2. */
    country: z.string().optional(),
    /** When they accepted the program's terms. */
    acceptedAt: z.string().optional(),
  }),
  /** The last decision: the note the store left, and when. */
  review: z.object({ note: z.string().optional(), at: z.string().optional() }),
  codes: z.array(AffiliateCodeItem),
  /** Their personal discount code, when they made one. */
  coupon: z
    .object({ code: z.string(), percent: z.number(), status: z.string() })
    .optional(),
  /** Visits on their links in the last 30 days, bots left out. */
  clicks30d: z.number().int(),
  orders: z.number().int(),
  totals: AffiliateTotals,
  joinedAt: z.string(),
  /** The decisions this operator may take now (empty without `REVIEW_AFFILIATES`). */
  decisions: z.array(AffiliateDecision),
});
export type AffiliateDetail = z.infer<typeof AffiliateDetail>;

/**
 * POST /affiliates/{id}/decision. Send `Idempotency-Key`: a retry gets the
 * first answer, and the decision, its email and its log entry happen once.
 *
 * Refusals: 409 CONFLICT `ALREADY_DECIDED` (the affiliate is no longer in
 * the state the decision starts from: someone decided first); 400
 * VALIDATION_ERROR `NOTE_REQUIRED` (`errors.note`) for a rejection with no
 * note.
 */
export const AffiliateDecisionRequest = z.object({
  decision: AffiliateDecision,
  /** Why: the applicant is told it on a rejection or a suspension. */
  note: z.string().trim().max(2000).optional(),
});
export type AffiliateDecisionRequest = z.infer<typeof AffiliateDecisionRequest>;

export const AFFILIATE_REASONS = ["ALREADY_DECIDED", "NOTE_REQUIRED"] as const;
export type AffiliateReason = (typeof AFFILIATE_REASONS)[number];
