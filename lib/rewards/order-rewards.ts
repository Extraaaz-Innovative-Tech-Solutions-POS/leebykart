import "server-only";
import type { ClientSession } from "mongoose";
import type { AffiliateRewardTicket } from "@/lib/affiliate/reward-jobs";
import type { ReferralRewardTicket } from "@/lib/referral/reward-jobs";
import {
  awardOrderLoyaltyPoints,
  markOrderLoyaltyAwardPending,
  reverseOrderLoyaltyPoints,
} from "@/lib/customers/customer";

/**
 * The one door every order-driven reward runs through: loyalty points, and —
 * from Phase 1 (affiliate commission) and Phase 2 (referral rewards) on —
 * those too. A paid order and a changed refund each fire exactly one of
 * these; three rewards wired as three separate calls at each of the order
 * lifecycle's many call sites would drift apart the first time one path
 * changed and the others didn't. Routed through here, they can't: every
 * caller below calls only `onOrderPaid` / `onOrderRefundsChanged`, never the
 * reward functions directly (enforced by `tests/order-rewards-guard.test.ts`).
 *
 * Loyalty's own pass-through signature (same return, same thrown error) is
 * preserved so every pre-Phase-1 caller's own `.catch` (or lack of one, where
 * a caller deliberately lets the error propagate) keeps working unchanged.
 * Affiliate commission runs after it and never on loyalty's behalf: a
 * failure in either is logged and does not stop the other, the same
 * independence the hook already had to keep when it grew a second reward. A
 * caller already inside a finance transaction passes its session through so
 * every reward's write lands in the same commit.
 */

/**
 * Fires once an order has been paid in full. Returns the points awarded.
 *
 * Loyalty is tried first but does not gate the rest: its failure is held back
 * until affiliate commission and the referral have had their turn, then thrown
 * as it would have been — a caller that retries on a thrown error (the durable
 * business-order operation) still does, and one that logs it still can.
 */
export async function onOrderPaid(orderId: string): Promise<number> {
  // Queue independently before loyalty can clear its own retry marker. A
  // crash between the two reward engines still leaves recoverable work.
  let affiliateTicket: AffiliateRewardTicket | null = null;
  try {
    const { queueAffiliateRewards } = await import("@/lib/affiliate/reward-jobs");
    affiliateTicket = await queueAffiliateRewards(orderId);
  } catch (error) {
    console.error("Rewards: failed to queue a paid order's affiliate work", orderId, error);
  }
  let referralTicket: ReferralRewardTicket | null = null;
  try {
    const { queueReferralRewards } = await import("@/lib/referral/reward-jobs");
    referralTicket = await queueReferralRewards(orderId);
  } catch (error) { console.error("Referral: failed to queue a paid order's reward work", orderId, error); }
  // Written before the award, cleared by it: if the award never happens (a
  // database error, the process dying right here) this note is what the
  // release job finds the order by and tries again.
  try {
    await markOrderLoyaltyAwardPending(orderId);
  } catch (error) {
    console.error("Rewards: failed to note a paid order's loyalty award for retry", orderId, error);
  }
  let points = 0;
  let loyaltyFailure: { error: unknown } | null = null;
  try {
    points = await awardOrderLoyaltyPoints(orderId);
  } catch (error) {
    loyaltyFailure = { error };
  }
  try {
    // Imported dynamically, not at the top of this file: every order and
    // refund path in the app reaches this hook, including a good number of
    // tests that mock their own narrow slice of `@/models`/`@/lib/db` and
    // have no reason to expect the affiliate engine's own model graph. A
    // static import would crash their whole module graph at load time; a
    // dynamic one rejects here instead, where this catch already logs it.
    const { createAffiliateCommissions, syncAffiliateCommissions } = await import("@/lib/affiliate/commissions");
    await createAffiliateCommissions(orderId);
    await syncAffiliateCommissions(orderId);
    if (affiliateTicket) {
      const { completeAffiliateRewards } = await import("@/lib/affiliate/reward-jobs");
      await completeAffiliateRewards(affiliateTicket);
    }
  } catch (error) {
    console.error("Rewards: failed to create affiliate commissions for a paid order", orderId, error);
  }
  // Same dynamic-import lesson, same reason — referral advancement never
  // gates loyalty's or the commission's own return value.
  try {
    const { advanceReferralOnOrderPaid } = await import("@/lib/referral/rewards");
    await advanceReferralOnOrderPaid(orderId);
    if (referralTicket) {
      const { completeReferralRewards } = await import("@/lib/referral/reward-jobs");
      await completeReferralRewards(referralTicket);
    }
  } catch (error) {
    console.error("Referral: failed to advance a referral on order paid", orderId, error);
  }
  // A storefront sale by an Extraaaz network seller is mirrored into the
  // network ledger; for every other order this is a no-op lookup.
  try {
    const { mirrorStorefrontOrder } = await import("@/lib/extraaaz/storefront-mirror");
    await mirrorStorefrontOrder(orderId);
  } catch (error) {
    console.error("Network: failed to mirror a paid order", orderId, error);
  }
  if (loyaltyFailure) throw loyaltyFailure.error;
  return points;
}

/**
 * Fires whenever an order's refunded total changes (a refund, a reversed
 * refund, an exchange or cancellation that gave money back). Returns the
 * signed point delta applied. Loyalty's failure is held back the same way
 * `onOrderPaid` holds it back.
 */
export async function onOrderRefundsChanged(
  orderId: string,
  session?: ClientSession,
): Promise<number> {
  let affiliateTicket: AffiliateRewardTicket | null = null;
  try {
    const { queueAffiliateRewards } = await import("@/lib/affiliate/reward-jobs");
    affiliateTicket = await queueAffiliateRewards(orderId, session);
  } catch (error) {
    console.error("Rewards: failed to queue a refund's affiliate work", orderId, error);
    if (session) throw error;
  }
  let referralTicket: ReferralRewardTicket | null = null;
  try {
    const { queueReferralRewards } = await import("@/lib/referral/reward-jobs");
    referralTicket = await queueReferralRewards(orderId, session);
  } catch (error) {
    console.error("Referral: failed to queue a refund's reward work", orderId, error);
    if (session) throw error;
  }
  let delta = 0;
  let loyaltyFailure: { error: unknown } | null = null;
  try {
    delta = await reverseOrderLoyaltyPoints(orderId, session);
  } catch (error) {
    loyaltyFailure = { error };
  }
  try {
    const { syncAffiliateCommissions } = await import("@/lib/affiliate/commissions");
    await syncAffiliateCommissions(orderId, session);
    if (affiliateTicket) {
      const { completeAffiliateRewards } = await import("@/lib/affiliate/reward-jobs");
      await completeAffiliateRewards(affiliateTicket, session);
    }
  } catch (error) {
    console.error("Rewards: failed to sync affiliate commissions for a refund change", orderId, error);
    if (session) throw error;
  }
  try {
    const { rejectReferralOnRefundChange } = await import("@/lib/referral/rewards");
    await rejectReferralOnRefundChange(orderId, session);
    if (referralTicket) {
      const { completeReferralRewards } = await import("@/lib/referral/reward-jobs");
      await completeReferralRewards(referralTicket, session);
    }
  } catch (error) {
    console.error("Referral: failed to react to a refund change", orderId, error);
    if (session) throw error;
  }
  try {
    const { mirrorStorefrontRefund } = await import("@/lib/extraaaz/storefront-mirror");
    await mirrorStorefrontRefund(orderId);
  } catch (error) {
    console.error("Network: failed to mirror a refund", orderId, error);
  }
  if (loyaltyFailure) throw loyaltyFailure.error;
  return delta;
}
