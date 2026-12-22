import "server-only";
import { Order, getSettingsLean } from "@/models";
import { releaseOrderLoyaltyPoints } from "@/lib/customers/customer";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import {
  LOYALTY_HOLD_OPTIONS,
  isRewardHoldOver,
  nextRewardCheckAt,
} from "@/lib/rewards/hold";
import { approveDueCommissions } from "@/lib/affiliate/commissions";

/** The release job's time budget: `maxDuration` of its cron route is 60 seconds. */
const RELEASE_BUDGET_MS = 40_000;
/** More than this many batches in one run means something is not moving. */
const MAX_BATCHES = 20;

/** How long after a failed attempt a missed award is tried again. */
const AWARD_RETRY_BACKOFF_MS = 60 * 60 * 1000;
/** A missed award that fails this many times is left for a person to look at. */
const AWARD_MAX_RETRIES = 10;

const RELEASE_FIELDS =
  "_id subOrders loyalty paymentStatus paymentMethod channel stripePaymentIntentId paymentCustody preorderOutstandingAmount preorderBalancePaidAt returnTerms createdAt status items";

/**
 * Pay an order's points whose award never happened.
 *
 * `onOrderPaid` notes an order (`loyalty.awardRetryAt`) before it tries to
 * award it, and the award clears the note. What is left with a note past due is
 * an order whose award failed or never ran — a database error, the process
 * dying between the payment and the award. Found by the note, not by looking
 * for paid orders without points: that would also reach every order paid
 * before the programme was switched on and hand them points nobody decided to
 * give.
 *
 * The attempt is pushed back before it is made, so an order that keeps failing
 * costs one try an hour rather than one on every run, and it is retried
 * through the same hook that missed it, which also gives affiliate commission
 * and the referral their second chance.
 *
 * Waits while the store has loyalty switched off: the award would earn nothing
 * and the order would use up its tries. Noted while it was on, it is paid once
 * it is on again.
 */
export async function retryMissedAwards(
  options: { limit?: number; now?: Date } = {},
): Promise<{ checked: number; recovered: number }> {
  if (!isLoyaltyOn((await getSettingsLean())?.orders)) return { checked: 0, recovered: 0 };
  const limit = options.limit ?? 100;
  const now = options.now ?? new Date();

  const due = await Order.find({
    "loyalty.awardRetryAt": { $lte: now },
    "loyalty.pointsAwarded": { $exists: false },
    "loyalty.awardRetries": { $not: { $gte: AWARD_MAX_RETRIES } },
  })
    .select("_id")
    .sort({ "loyalty.awardRetryAt": 1 })
    .limit(limit)
    .lean();

  let recovered = 0;
  for (const order of due) {
    try {
      await Order.updateOne(
        { _id: order._id, "loyalty.pointsAwarded": { $exists: false } },
        {
          $set: { "loyalty.awardRetryAt": new Date(now.getTime() + AWARD_RETRY_BACKOFF_MS) },
          $inc: { "loyalty.awardRetries": 1 },
        },
      );
      const { onOrderPaid } = await import("@/lib/rewards/order-rewards");
      if ((await onOrderPaid(String(order._id))) > 0) recovered += 1;
    } catch (error) {
      console.error("Rewards: a missed loyalty award failed again", String(order._id), error);
    }
  }
  return { checked: due.length, recovered };
}

/**
 * Move every order's pending loyalty points to available once their reward
 * hold has cleared (D5), approve every affiliate commission row whose own
 * consignment has cleared the same hold (P1-2), release every referral
 * reward whose own Referral has cleared it too (P2-3), and expire a
 * friend's unused referral coupon — the hourly job behind
 * `/api/cron/order-rewards`.
 *
 * Loyalty's candidates are a queue ordered by `loyalty.nextCheckAt`: the orders
 * with points still pending whose turn has come, oldest first, and those never
 * given a turn (awarded before the queue existed) ahead of all. Each order
 * looked at and not yet releasable is given its next turn — exactly when its
 * hold ends once everything is delivered, otherwise half a day on — so it goes
 * to the back instead of staying at the front. Candidates used to be the first
 * N orders whose estimate had passed, checked for delivery only after the
 * limit was applied: enough orders still on their way filled every run and an
 * order that could have been released further down was never reached.
 *
 * `releaseOrderLoyaltyPoints` re-checks the real hold itself, so an order the
 * queue let through too early is simply skipped this run and given a later
 * turn, not released early. A run takes batches until the queue has nothing
 * due, or its time is up. `approveDueCommissions`, `releaseDueReferralRewards`
 * and `expireStaleReferrals` each run their own candidate query (on
 * `AffiliateCommission.holdUntil` or `Referral` fields, not an `Order` field)
 * and the same re-check, independently: a failure in one reward must not stop
 * the cron from running the others.
 *
 * Phase 0's `lib/rewards/order-rewards.ts` hook (`onOrderPaid` /
 * `onOrderRefundsChanged`) does not carry this: it is its own cron entry
 * point, not a reward fired by an order event.
 */
export async function releaseDueRewards(
  options: { limit?: number; budgetMs?: number } = {},
): Promise<{
  checked: number;
  released: number;
  pointsReleased: number;
  commissions: { checked: number; approved: number; reversed: number };
  referrals: { checked: number; rewarded: number; expired: number };
  awards: { checked: number; recovered: number };
}> {
  const limit = options.limit ?? 500;
  const budgetMs = options.budgetMs ?? RELEASE_BUDGET_MS;
  const startedAt = Date.now();
  const now = new Date();

  let checked = 0;
  let released = 0;
  let pointsReleased = 0;

  const settings = await getSettingsLean();
  const seen = new Set<string>();

  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const candidates = await Order.find({
      "loyalty.pointsAwarded": { $exists: true },
      "loyalty.base": "merchandise",
      "loyalty.releasedAt": { $exists: false },
      $or: [
        { "loyalty.nextCheckAt": { $lte: now } },
        { "loyalty.nextCheckAt": null },
      ],
    })
      .select(RELEASE_FIELDS)
      .sort({ "loyalty.nextCheckAt": 1 })
      .limit(limit)
      .lean();

    // Nothing new to look at: whatever is left was already given its turn this
    // run and could not be moved on. Stop rather than look at it again.
    const fresh = candidates.filter((order) => !seen.has(String(order._id)));
    if (fresh.length === 0) break;
    for (const order of fresh) seen.add(String(order._id));

    const later: Array<{
      updateOne: {
        filter: Record<string, unknown>;
        update: Record<string, unknown>;
      };
    }> = [];
    for (const order of fresh) {
      if (isRewardHoldOver(order, settings, now, undefined, LOYALTY_HOLD_OPTIONS)) {
        const points = await releaseOrderLoyaltyPoints(String(order._id));
        released += 1;
        pointsReleased += points;
        // Released, the order has no next turn; the update below does nothing
        // for it. Refused by the release's own re-check, it is given one.
        if (points > 0) continue;
      }
      later.push({
        updateOne: {
          filter: { _id: order._id, "loyalty.releasedAt": { $exists: false } },
          update: {
            $set: { "loyalty.nextCheckAt": nextRewardCheckAt(order, settings, now) },
          },
        },
      });
    }
    checked += fresh.length;
    if (later.length > 0) await Order.bulkWrite(later, { ordered: false });

    if (candidates.length < limit || Date.now() - startedAt > budgetMs) break;
  }

  let commissions = { checked: 0, approved: 0, reversed: 0 };
  try {
    const { retryAffiliateRewards } = await import("@/lib/affiliate/reward-jobs");
    await retryAffiliateRewards({ limit });
  } catch (error) {
    console.error("Rewards: failed to retry affiliate commission work", error);
  }
  try {
    commissions = await approveDueCommissions({ limit });
  } catch (error) {
    console.error("Rewards: failed to approve due affiliate commissions", error);
  }

  let referrals = { checked: 0, rewarded: 0, expired: 0 };
  try {
    const { retryReferralRewards } = await import("@/lib/referral/reward-jobs");
    await retryReferralRewards({ limit });
  } catch (error) { console.error("Rewards: failed to retry referral work", error); }
  try {
    const { releaseDueReferralRewards, expireStaleReferrals } = await import(
      "@/lib/referral/rewards"
    );
    const [rewardResult, expired] = await Promise.all([
      releaseDueReferralRewards({ limit }),
      expireStaleReferrals(limit),
    ]);
    referrals = { ...rewardResult, expired };
  } catch (error) {
    console.error("Rewards: failed to release due referral rewards", error);
  }

  let awards = { checked: 0, recovered: 0 };
  try {
    awards = await retryMissedAwards({ now });
  } catch (error) {
    console.error("Rewards: failed to retry missed loyalty awards", error);
  }

  return { checked, released, pointsReleased, commissions, referrals, awards };
}
