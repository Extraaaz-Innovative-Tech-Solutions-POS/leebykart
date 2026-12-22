/**
 * Refer & Earn (the website's /account/refer): a shopper's own referral
 * code and share link, who they referred and what came of it, and claiming
 * a friend's code themselves.
 *
 * The web binds a referral through the `storify_aff` cookie, right after
 * sign-up or sign-in — the app has no cookie at all, so `POST /refer/claim`
 * takes the code directly instead. Everything else (eligibility, the
 * friend's coupon, the reward lifecycle) is the website's own, unchanged.
 */
import * as z from "zod";

import { Money } from "./common";

/** Why the caller cannot hold a referral code (`GET /refer/me`'s `reason`). */
export const REFER_INELIGIBLE_REASONS = [
  /** The referral program is off. */
  "disabled",
  /** Staff and admins do not refer. */
  "staff",
  /** An affiliate already earns through that program instead (D4). */
  "affiliate",
  /** The store asks for a verified email first. */
  "unverified",
  /** Fewer delivered orders than the program's own minimum. */
  "minDeliveredOrders",
] as const;
export const ReferIneligibleReason = z.enum(REFER_INELIGIBLE_REASONS);
export type ReferIneligibleReason = z.infer<typeof ReferIneligibleReason>;

export const REFERRAL_STATUSES = [
  /** Signed up under the code; no order yet. */
  "signed_up",
  /** Placed an order; still short of the reward's own conditions. */
  "ordered",
  /** Past the order, waiting out the hold (the same hold a commission uses). */
  "pending",
  /** The reward landed. */
  "rewarded",
  /** Fraud, a refund that erased it, or a stale, unused code. */
  "rejected",
  /** The friend's own coupon lapsed unused. */
  "expired",
  /** The reward landed, then an admin took back what was not yet spent. */
  "revoked",
] as const;
export const ReferralStatus = z.enum(REFERRAL_STATUSES);
export type ReferralStatus = z.infer<typeof ReferralStatus>;

/** What a friend's reward turned out to be — never both at once. */
export const ReferFriendReward = z.union([
  z.object({ type: z.literal("store_credit"), amount: Money }),
  z.object({ type: z.literal("points"), points: z.number() }),
]);
export type ReferFriendReward = z.infer<typeof ReferFriendReward>;

/** One row of the referrer's own friends list. Never a friend's full address. */
export const ReferFriend = z.object({
  /** The friend's first name, or a masked email when there is no account yet. */
  label: z.string(),
  status: ReferralStatus,
  /** Left out until `status` is `rewarded`. */
  reward: ReferFriendReward.optional(),
  createdAt: z.string(),
});
export type ReferFriend = z.infer<typeof ReferFriend>;

/** How close the referrer is to the program's yearly reward cap. */
export const ReferYearlyCap = z.object({
  limit: z.number(),
  used: z.number(),
});
export type ReferYearlyCap = z.infer<typeof ReferYearlyCap>;

/**
 * GET /refer/me: the caller's own code, the terms, their friends, and a
 * ready-to-send share message in the caller's own locale. Minted on first
 * call, same as the website (`getOrCreateReferralCode`).
 */
export const ReferMe = z.discriminatedUnion("eligible", [
  z.object({
    eligible: z.literal(false),
    reason: ReferIneligibleReason,
    /** Set only when `reason` is `minDeliveredOrders`. */
    minDeliveredOrders: z.number().optional(),
  }),
  z.object({
    eligible: z.literal(true),
    code: z.string(),
    /** Opens `/r/{code}` — the website's own share link. */
    link: z.string(),
    /** The template's `{percent}`/`{link}` already filled in, this locale's words. */
    shareText: z.string(),
    /** What the friend's own one-time coupon is worth. */
    friendPercent: z.number(),
    rewardType: z.enum(["store_credit", "points"]),
    /** Set when `rewardType` is `store_credit`, in the store's own currency. */
    reward: Money.optional(),
    /** Set when `rewardType` is `points`. */
    rewardPoints: z.number().optional(),
    friends: z.array(ReferFriend),
    /** Left out unless the referrer is close to it (the website's own threshold). */
    yearlyCap: ReferYearlyCap.optional(),
  }),
]);
export type ReferMe = z.infer<typeof ReferMe>;

/**
 * POST /refer/claim: the caller's own code, typed in or opened from a deep
 * link — read it right after sign-up and after every sign-in, with no body
 * otherwise. Not an error on any `outcome`: most calls have nothing to
 * claim, and the app shows its own words for whichever `outcome` came back.
 */
export const ReferClaimRequest = z.object({
  code: z.string().trim().min(1).max(20),
});
export type ReferClaimRequest = z.infer<typeof ReferClaimRequest>;

export const REFER_CLAIM_OUTCOMES = [
  /** Bound: the friend's coupon, if any, is ready to use. */
  "claimed",
  /** Already bound earlier (signing in again, say) — not a second claim. */
  "already_referred",
  /** The caller's own code. */
  "self",
  /** An earlier paid order makes this account not a new customer. */
  "not_new_customer",
  /** The code exists but its program is off right now. */
  "disabled",
  /** No such code. */
  "invalid_code",
] as const;
export const ReferClaimOutcome = z.enum(REFER_CLAIM_OUTCOMES);
export type ReferClaimOutcome = z.infer<typeof ReferClaimOutcome>;

export const ReferClaimResult = z.object({
  outcome: ReferClaimOutcome,
  /** Set only on `claimed`: the friend's own one-time discount code. */
  couponCode: z.string().optional(),
});
export type ReferClaimResult = z.infer<typeof ReferClaimResult>;
