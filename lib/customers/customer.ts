import { connectDB } from "@/lib/db";
import {
  CustomerProfile,
  LoyaltyTransaction,
  Order,
  QuoteRequest,
  ReturnRequest,
  Review,
  User,
  Wishlist,
  getSettingsLean,
} from "@/models";
import type { LoyaltyTransactionKind } from "@/models";
import type { CustomerStats, LoyaltyTier } from "@/types";
import {
  DEFAULT_LOYALTY_SPEND_PER_POINT,
  computeMerchandiseRefundPointDelta,
  computePointsFromRewardableAmount,
  computeRefundPointDelta,
  isLoyaltyOn,
  normalizeSpendPerPoint,
  orderSpendPerPoint,
} from "@/lib/customers/loyalty";
import {
  REWARD_CREDIT_SOURCES,
  StoreCreditTransaction,
} from "@/models/store-credit.model";
import {
  adjustPending,
  clawbackPoints,
  currentTierRules,
  grantPoints,
  withEnclosedLoyaltyWrites,
  withLoyaltyTransaction,
} from "@/lib/loyalty/balance";
import {
  effectiveSpendPerPoint,
  loyaltyTierRules,
  tierBonusPercent,
  tierFieldsStage,
  tierSwitchExpression,
} from "@/lib/loyalty/tier-rules";
import { LoyaltyLot } from "@/models/loyalty-lot.model";
import { rewardableAllocations, rewardableAmount } from "@/lib/rewards/rewardable-amount";
import {
  LOYALTY_HOLD_OPTIONS,
  estimatedRewardHoldUntil,
  isRewardHoldOver,
  nextRewardCheckAt,
} from "@/lib/rewards/hold";
import { refundedMerchandise } from "@/lib/rewards/refunded-merchandise";
import { type ClientSession, Types } from "mongoose";

// The rules themselves live in `lib/loyalty.ts`, which the admin customer form
// also imports — a client component cannot pull in this module's Mongoose
// dependencies. Re-exported so existing server-side importers are unaffected.
export {
  LOYALTY_THRESHOLDS,
  computeLoyaltyTier,
  computePointsFromOrder,
  computeRefundPointDelta,
} from "@/lib/customers/loyalty";
import { roundMoney } from "@/lib/intl/money";
import {
  NON_CUSTOMER_ACCOUNT_FILTER,
  isCustomerAccount,
} from "@/lib/access/customer-account";
import {
  setMarketingConsent,
  type MarketingConsentResult,
} from "@/lib/customers/marketing-consent";
import {
  carryGuestProfileForward,
  type ProfileLike,
} from "@/lib/customers/profile-merge";
import {
  MARKETING_CHANNEL,
  MARKETING_CONSENT_SOURCE,
  MARKETING_CONSENT_STATE,
  MARKETING_OPT_IN_LEVEL,
  USER_ROLES,
} from "@/config/app.config";
import { COLLECTED_ORDER_MATCH } from "@/lib/orders/order-payment-status";

export function normalizeGuestEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

// The rule this file first wrote now lives in `lib/orders/order-payment-status.ts`,
// where the dashboard, the analytics page and the order stats strip read it too.

const ORDER_STATS_GROUP = {
  $group: {
    _id: null as null,
    totalOrders: { $sum: 1 },
    totalSpent: { $sum: "$total" },
    averageOrderValue: { $avg: "$total" },
    lastOrderDate: { $max: "$createdAt" },
  },
};

const EMPTY_ORDER_STATS = {
  totalOrders: 0,
  totalSpent: 0,
  averageOrderValue: 0,
  lastOrderDate: null,
};

/**
 * The order's customer when that is a shopper's account.
 *
 * Not the cart id a guest checkout carries in `customerId`, and not the
 * cashier, seller or admin a counter sale is filed under when the till names
 * nobody — only a shopper earns points. Checked on the account rather than on
 * the order's shape because a claimed guest order is relinked to the account
 * it was claimed by: from then on the account, not the email the order was
 * placed under, owns its points.
 */
async function shopperAccountId(
  order: { customerId?: unknown },
  session: ClientSession | null,
): Promise<string | null> {
  if (!order.customerId) return null;
  const customerId = String(order.customerId);
  if (!Types.ObjectId.isValid(customerId)) return null;
  const shopper = await User.exists({
    _id: customerId,
    $nor: NON_CUSTOMER_ACCOUNT_FILTER.$or,
  }).session(session ?? null);
  return shopper ? customerId : null;
}

/**
 * The part of an order paid with something that must not earn points (D8):
 * store credit whose lots came from a reward source (referral rewards and
 * affiliate payouts) — read from the order's redeem transaction's `lots`, each
 * resolved back to the issuing lot's own `source` — and whatever loyalty points
 * paid, which came from points already earned.
 */
async function rewardCreditSpentOn(
  order: { _id: unknown },
  session: ClientSession | null,
): Promise<number> {
  const redeem = await StoreCreditTransaction.findOne({
    orderId: order._id,
    type: "redeem",
    status: "spent",
  })
    .select("lots loyalty.amount")
    .session(session ?? null)
    .lean<{
      lots?: Array<{ lotId: Types.ObjectId; amount: number }>;
      loyalty?: { amount?: number };
    } | null>();
  // What points paid earns nothing either: a reward paying for part of an order
  // should not itself mint more reward.
  const pointsPaid = Math.max(0, Number(redeem?.loyalty?.amount) || 0);
  if (!redeem?.lots?.length) return pointsPaid;

  const lots = await StoreCreditTransaction.find({
    _id: { $in: redeem.lots.map((lot) => lot.lotId) },
  })
    .select("source")
    .session(session ?? null)
    .lean<Array<{ _id: Types.ObjectId; source: string }>>();
  const rewardLotIds = new Set(
    lots
      .filter((lot) => (REWARD_CREDIT_SOURCES as readonly string[]).includes(lot.source))
      .map((lot) => String(lot._id)),
  );
  if (rewardLotIds.size === 0) return pointsPaid;
  return (
    pointsPaid +
    redeem.lots.reduce(
      (sum, lot) => (rewardLotIds.has(String(lot.lotId)) ? sum + lot.amount : sum),
      0,
    )
  );
}

/** A shopper's profile, created with its defaults if it does not exist yet. */
async function upsertShopperProfileId(
  customerId: string,
  session: ClientSession | null,
): Promise<Types.ObjectId> {
  const profile = await CustomerProfile.findOneAndUpdate(
    { userId: new Types.ObjectId(customerId) },
    {
      $setOnInsert: {
        loyaltyPoints: 0,
        lifetimePoints: 0,
        pendingLoyaltyPoints: 0,
        loyaltyTier: "bronze",
      },
    },
    { upsert: true, new: true, session: session ?? undefined },
  )
    .select("_id")
    .lean<{ _id: Types.ObjectId }>();
  return profile._id;
}

/** The email-keyed profile of a guest checkout, created if it does not exist yet. */
async function upsertGuestProfileId(
  guestEmail: string,
  session: ClientSession | null,
): Promise<Types.ObjectId> {
  const profile = await CustomerProfile.findOneAndUpdate(
    { isGuest: true, email: guestEmail },
    {
      $setOnInsert: {
        isGuest: true,
        email: guestEmail,
        loyaltyPoints: 0,
        lifetimePoints: 0,
        pendingLoyaltyPoints: 0,
        loyaltyTier: "bronze",
      },
    },
    { upsert: true, new: true, session: session ?? undefined },
  )
    .select("_id")
    .lean<{ _id: Types.ObjectId }>();
  return profile._id;
}

/**
 * The CustomerProfile an order's points are awarded to — creating it (guest or
 * registered) if it does not exist yet, same as `ensureCustomerProfile` does
 * for a signed-in shopper. `null` when nobody can earn them: the order's
 * customer is not a shopper (a counter sale rung up with no customer filed
 * under its cashier, an old guest order whose customerId is a cart) and it
 * carries no guest email.
 *
 * The shopper's account comes first. A claimed guest order keeps the email it
 * was placed under but is relinked to the account that claimed it; reading the
 * email first sent its points back to a guest profile created anew, apart
 * from the account that now owned the order.
 */
async function resolveAwardProfileId(
  order: { customerId?: unknown; guestEmail?: string | null },
  session: ClientSession | null,
): Promise<Types.ObjectId | null> {
  const shopperId = await shopperAccountId(order, session);
  if (shopperId) return upsertShopperProfileId(shopperId, session);
  const guestEmail = normalizeGuestEmail(order.guestEmail);
  return guestEmail ? upsertGuestProfileId(guestEmail, session) : null;
}

/**
 * The profile that holds an order's points once they have been awarded — the
 * one its `order_pending` ledger row names.
 *
 * Not worked out afresh from the order, which can have changed hands since: a
 * guest's profile is retired into the account that claims it, and that move
 * re-points the ledger rows with it (`absorbGuestProfile`) but cannot know
 * which orders are mid-flight. The ledger row is the one record that always
 * follows the points. Only when it names a profile that no longer exists, or
 * the order has no row (awarded before the ledger), is the owner worked out
 * again.
 */
async function resolveSettlementProfileId(
  order: { _id: unknown; customerId?: unknown; guestEmail?: string | null },
  session: ClientSession | null,
): Promise<Types.ObjectId | null> {
  const pending = await LoyaltyTransaction.findOne({
    orderId: order._id,
    kind: "order_pending",
  })
    .select("customerProfileId")
    .session(session ?? null)
    .lean<{ customerProfileId?: Types.ObjectId } | null>();
  if (pending?.customerProfileId) {
    const alive = await CustomerProfile.exists({
      _id: pending.customerProfileId,
    }).session(session ?? null);
    if (alive) return pending.customerProfileId;
  }
  return resolveAwardProfileId(order, session);
}

/**
 * Award an order's whole-number points exactly once after its full payment
 * has been committed. The order's loyalty subdocument is the durable retry
 * claim.
 *
 * Earned on the merchandise base (D6 — the same base the affiliate commission
 * and the vendor payout use), minus whatever part was paid with
 * reward-sourced store credit (D8), at the store's current rate — stamped on
 * the order so a later change of rate never re-prices them. The points go to
 * `pendingLoyaltyPoints` only: they become spendable, and start counting
 * toward the tier, once `releaseDueRewards` clears the hold: delivered, past
 * the return window (D5).
 *
 * Only a shopper earns. If the order's customer is not one (a counter sale
 * rung up with no customer, filed under its cashier) and the order carries no
 * guest email, the order is claimed with nothing earned and finished at once —
 * the points would otherwise have gone to whoever happened to run the till.
 */
export async function awardOrderLoyaltyPoints(orderId: string): Promise<number> {
  const settings = await getSettingsLean();
  // Nothing is earned while the store has loyalty switched off (`isLoyaltyOn`).
  // The order is left without a `loyalty` record, so a refund has nothing to
  // take back, and switching it on again pays nothing for the orders between.
  if (!isLoyaltyOn(settings?.orders)) return 0;
  const spendPerPoint = normalizeSpendPerPoint(settings?.orders?.loyaltySpendPerPoint);
  return withLoyaltyTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session).lean();
    if (!order?.customerId || order.paymentStatus !== "paid") return 0;
    if (order.loyalty?.pointsAwarded !== undefined) return 0;

    const rewardable = rewardableAmount(order);
    const creditExcluded = await rewardCreditSpentOn(order, session);
    // The best bonus any tier pays: an order that earns nothing even at that
    // rate earns nothing for anyone, and no profile need be looked up (or made)
    // for it. With no bonus set, it is the plain rate and the same arithmetic as
    // before tiers paid anything.
    const tierRules = loyaltyTierRules(settings?.orders);
    const bestBonus = Math.max(...Object.values(tierRules.bonusPercent));
    let points = computePointsFromRewardableAmount(
      rewardable,
      creditExcluded,
      effectiveSpendPerPoint(spendPerPoint, bestBonus),
    );

    // Whose points they are is settled before the order is claimed, so an
    // order nobody can earn from is not left saying it earned.
    let profileId: Types.ObjectId | null = null;
    let bonusPercent = 0;
    if (points > 0) {
      profileId = await resolveAwardProfileId(order, session);
      if (!profileId) {
        points = 0;
      } else if (bestBonus > 0) {
        // The customer's tier as it stands when the order is paid, and stamped
        // on the order: a refund works out what it should still carry at the
        // rate it was earned at, not at whatever the tier pays then.
        const holder = await CustomerProfile.findById(profileId)
          .select("loyaltyTier")
          .session(session)
          .lean<{ loyaltyTier?: LoyaltyTier } | null>();
        bonusPercent = tierBonusPercent(holder?.loyaltyTier, tierRules);
        points = computePointsFromRewardableAmount(
          rewardable,
          creditExcluded,
          effectiveSpendPerPoint(spendPerPoint, bonusPercent),
        );
      }
    }

    const now = new Date();
    const pendingUntil = estimatedRewardHoldUntil(order, settings);

    const claim = await Order.updateOne(
      {
        _id: order._id,
        paymentStatus: "paid",
        "loyalty.pointsAwarded": { $exists: false },
      },
      {
        $set: {
          "loyalty.pointsAwarded": points,
          "loyalty.pointsReversed": 0,
          "loyalty.spendPerPoint": spendPerPoint,
          ...(bonusPercent > 0 ? { "loyalty.tierBonusPercent": bonusPercent } : {}),
          "loyalty.awardedAt": now,
          "loyalty.base": "merchandise",
          "loyalty.rewardableAmount": rewardable,
          "loyalty.creditExcluded": creditExcluded,
          "loyalty.allocations": rewardableAllocations(order),
          ...(pendingUntil ? { "loyalty.pendingUntil": pendingUntil } : {}),
          // Points still to release join the release job's queue; an order that
          // earned nothing has nothing to wait for and is finished here, so the
          // job never looks at it.
          ...(points > 0
            ? { "loyalty.nextCheckAt": nextRewardCheckAt(order, settings, now) }
            : { "loyalty.releasedAt": now }),
        },
        $unset: { "loyalty.awardRetryAt": "", "loyalty.awardRetries": "" },
      },
      { session: session ?? undefined },
    );
    if (claim.matchedCount !== 1) return 0;

    if (points > 0 && profileId) {
      await adjustPending({
        profileId,
        points,
        kind: "order_pending",
        orderId: order._id,
        idempotencyKey: `order_pending:${order._id}`,
        session,
      });
    }

    return points;
  });
}

/** How long after an order is paid its award is retried, should it not have happened. */
const AWARD_RETRY_AFTER_MS = 15 * 60 * 1000;

/**
 * Note on a freshly paid order that its points have yet to be awarded, so the
 * release job (`retryMissedAwards`) can find it if the award never happens.
 *
 * The award is a step run after a payment that has already been taken; a
 * database error, or the process dying in between, used to leave the order
 * paid and the shopper without points, with nothing left to say so. Written
 * before the award and cleared by it, the note is the only record that
 * survives such a gap — and unlike a sweep over every paid order, it can never
 * reach back to an order that was paid before the programme was switched on.
 */
export async function markOrderLoyaltyAwardPending(orderId: string): Promise<void> {
  // No award to retry while loyalty is off: the award itself earns nothing then.
  if (!isLoyaltyOn((await getSettingsLean())?.orders)) return;
  await Order.updateOne(
    {
      _id: orderId,
      paymentStatus: "paid",
      "loyalty.pointsAwarded": { $exists: false },
      "loyalty.awardRetryAt": { $exists: false },
    },
    { $set: { "loyalty.awardRetryAt": new Date(Date.now() + AWARD_RETRY_AFTER_MS) } },
  );
}

/**
 * Reverse only the additional point amount implied by the order's cumulative
 * successful refunds. Re-running after the same refund is a no-op.
 *
 * An order with no `loyalty.base` was awarded before P0-5 under the
 * total-based rule and keeps following it exactly — the branch below is
 * untouched from before this change. A merchandise-base order is reversed
 * proportionally against its rewardable amount instead (D6), from
 * `pendingLoyaltyPoints` before `releaseDueRewards` runs, from
 * `loyaltyPoints`/`lifetimePoints` after.
 *
 * Each reversal is its own ledger event, keyed by how many reversals the order
 * has had. Keyed by the amount already reversed, as it was, a refund the
 * gateway rejected and a new refund of the same size met the very first
 * reversal's key again: the write read as already done, and inside a
 * transaction the collision aborted the commit.
 */
export async function reverseOrderLoyaltyPoints(
  orderId: string,
  enclosingSession?: ClientSession,
): Promise<number> {
  const work = async (session: ClientSession | null) => {
    const order = await Order.findById(orderId).session(session).lean();
    if (!order?.customerId || order.loyalty?.pointsAwarded === undefined) {
      return 0;
    }

    const pointsReversed = order.loyalty.pointsReversed ?? 0;
    // An order with no base was awarded before P0-5, straight to the spendable
    // balance and under the total-based rule; it never had pending points.
    const legacy = !order.loyalty.base;

    let delta: number;
    if (legacy) {
      delta = computeRefundPointDelta(
        order.loyalty.pointsAwarded,
        pointsReversed,
        order.refundedTotal ?? 0,
        orderSpendPerPoint(order.loyalty, DEFAULT_LOYALTY_SPEND_PER_POINT),
      );
    } else {
      // The refunds that count are those for the consignments the order earned
      // from. A refund for one cancelled before the order earned (money going
      // back for goods that were never going to ship) never contributed to the
      // points, so it takes none back.
      const allocations = order.loyalty.allocations;
      const refundedMerchandiseAmount = await refundedMerchandise(
        String(order._id),
        Array.isArray(allocations)
          ? {
              onlyVendorIds: allocations.map((allocation) =>
                String(allocation.vendorId ?? ""),
              ),
              base: order.loyalty.rewardableAmount ?? 0,
            }
          : {},
      );
      delta = computeMerchandiseRefundPointDelta(
        order.loyalty.pointsAwarded,
        pointsReversed,
        order.loyalty.rewardableAmount ?? 0,
        order.loyalty.creditExcluded ?? 0,
        refundedMerchandiseAmount,
        orderSpendPerPoint(order.loyalty, DEFAULT_LOYALTY_SPEND_PER_POINT),
      );
    }
    if (delta === 0) return 0;

    const released = legacy || order.loyalty.releasedAt !== undefined;
    const reversalCount = order.loyalty.reversalCount;
    const claim = await Order.updateOne(
      {
        _id: order._id,
        "loyalty.pointsAwarded": order.loyalty.pointsAwarded,
        "loyalty.pointsReversed": pointsReversed,
        // The count is part of the claim too: with only the amount in it, a
        // reversal read before a refund was taken back could still win after
        // the amount had come round to the same figure again.
        "loyalty.reversalCount": reversalCount ?? { $exists: false },
        ...(legacy
          ? {}
          : released
            ? { "loyalty.releasedAt": { $exists: true } }
            : { "loyalty.releasedAt": { $exists: false } }),
      },
      {
        $set: {
          "loyalty.pointsReversed": pointsReversed + delta,
          "loyalty.lastReversedAt": new Date(),
        },
        $inc: { "loyalty.reversalCount": 1 },
      },
      { session: session ?? undefined },
    );
    if (claim.matchedCount !== 1) return 0;

    const profileId = legacy
      ? await resolveAwardProfileId(order, session)
      : await resolveSettlementProfileId(order, session);
    if (profileId) {
      // `r` keeps these apart from the keys written before there was a count,
      // which were the bare amount already reversed.
      const idempotencyKey = `order_reverse:${order._id}:r${(reversalCount ?? 0) + 1}`;
      if (!released) {
        await adjustPending({
          profileId,
          points: -delta,
          kind: "order_reverse",
          orderId: order._id,
          idempotencyKey,
          session,
        });
      } else if (delta > 0) {
        // Points taken back from what they can spend, and owed if they have
        // spent them already.
        await clawbackPoints({
          profileId,
          points: delta,
          kind: "order_reverse",
          countsTowardTier: true,
          orderId: order._id,
          idempotencyKey,
          session,
        });
      } else {
        // A refund the gateway rejected: the points it took come back.
        await grantPoints({
          profileId,
          points: -delta,
          kind: "order_reverse",
          source: "restore",
          countsTowardTier: true,
          orderId: order._id,
          idempotencyKey,
          session,
        });
      }
    }
    return delta;
  };
  // Reversing a refund must restore the order and the customer's points in
  // the same commit; do not open a separate transaction inside that commit.
  if (!enclosingSession) return withLoyaltyTransaction(work);
  // The rows it writes are posted to the finance ledger when the caller's
  // commit lands, as a transaction of our own would have done; with no commit to
  // wait for they are left to the finance sweep, as before.
  const { afterFinanceCommit } = await import("@/lib/finance/transaction");
  return withEnclosedLoyaltyWrites(() => work(enclosingSession), afterFinanceCommit);
}

/**
 * Move an order's pending points to available once every one of its
 * consignments has cleared the reward hold (D5) — called by
 * `releaseDueRewards`.
 *
 * Claimed once per order (`loyalty.releasedAt` is the claim), moving
 * `pointsAwarded − pointsReversed` as it stands at the moment of release —
 * any further reversal after this point works on `loyaltyPoints` directly
 * (see `reverseOrderLoyaltyPoints`).
 */
export async function releaseOrderLoyaltyPoints(orderId: string): Promise<number> {
  const settings = await getSettingsLean();
  return withLoyaltyTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session).lean();
    if (!order || order.loyalty?.pointsAwarded === undefined) return 0;
    if (order.loyalty.base !== "merchandise") return 0;
    if (order.loyalty.releasedAt !== undefined) return 0;
    // Re-checked here, not just trusted from the caller: this is the write
    // that actually moves the points, and the release job's own pick of
    // candidates is only a queue position (`loyalty.nextCheckAt`), not the
    // claim. Judged without regard to who was handed the shopper's money — see
    // `LOYALTY_HOLD_OPTIONS`.
    if (!isRewardHoldOver(order, settings, new Date(), undefined, LOYALTY_HOLD_OPTIONS)) {
      return 0;
    }

    const pointsAwarded = order.loyalty.pointsAwarded;
    const pointsReversed = order.loyalty.pointsReversed ?? 0;
    const remaining = Math.max(0, pointsAwarded - pointsReversed);

    const claim = await Order.updateOne(
      {
        _id: order._id,
        "loyalty.pointsAwarded": pointsAwarded,
        "loyalty.pointsReversed": pointsReversed,
        "loyalty.releasedAt": { $exists: false },
      },
      {
        $set: { "loyalty.releasedAt": new Date() },
        $unset: { "loyalty.nextCheckAt": "" },
      },
      { session: session ?? undefined },
    );
    if (claim.matchedCount !== 1) return 0;

    if (remaining > 0) {
      const profileId = await resolveSettlementProfileId(order, session);
      if (profileId) {
        // Out of pending and into a lot of spendable points in one row, less
        // whatever the customer still owes.
        const { applied, lotPoints } = await grantPoints({
          profileId,
          points: remaining,
          kind: "order_release",
          source: "order",
          countsTowardTier: true,
          pendingDebit: remaining,
          orderId: order._id,
          idempotencyKey: `order_release:${order._id}`,
          session,
        });
        // What became spendable is told to the customer by the loyalty cron
        // (`notifyReleasedPoints`), not here: a release run can hold hundreds of
        // orders, and a mail per order would use up the run's minute. Noted in
        // the same commit as the release, and only while the store runs the
        // programme: nobody can see their points while it is off, and switching
        // it on again does not announce a backlog. Points that went to repay
        // what the customer owed are not spendable and are not announced.
        if (applied && lotPoints > 0 && isLoyaltyOn(settings?.orders)) {
          await Order.updateOne(
            { _id: order._id },
            { $set: { "loyalty.noticePoints": lotPoints } },
            { session: session ?? undefined },
          );
        }
      }
    }
    return remaining;
  });
}


/**
 * Give points, or take them back, at once — referral rewards (P2-3) and manual
 * adjustments. `countsTowardTier` decides whether `lifetimePoints` moves too;
 * a referral reward does not count toward the referrer's own tier (per the
 * affiliate program's decisions).
 *
 * A positive amount is a lot of spendable points, less whatever the customer
 * owes. A negative one is taken from their lots; if they have spent some of
 * what is being taken back, the rest becomes debt rather than disappearing.
 */
export async function issueLoyaltyPoints(params: {
  profileId: string;
  points: number;
  kind: Extract<LoyaltyTransactionKind, "referral" | "adjustment">;
  countsTowardTier: boolean;
  idempotencyKey: string;
  referralId?: string;
  note?: string;
  /** The admin who made a manual adjustment. */
  actorId?: string;
}): Promise<number> {
  if (!Types.ObjectId.isValid(params.profileId)) {
    throw new Error(`issueLoyaltyPoints: invalid profileId ${params.profileId}`);
  }
  const points = Math.trunc(Number(params.points) || 0);
  return withLoyaltyTransaction(async (session) => {
    const existing = await LoyaltyTransaction.findOne({
      idempotencyKey: params.idempotencyKey,
    })
      .session(session)
      .lean<{ points: number } | null>();
    if (existing) return existing.points;
    if (points === 0) return 0;

    const common = {
      profileId: new Types.ObjectId(params.profileId),
      kind: params.kind,
      countsTowardTier: params.countsTowardTier,
      referralId: params.referralId ? new Types.ObjectId(params.referralId) : undefined,
      actorId:
        params.actorId && Types.ObjectId.isValid(params.actorId)
          ? new Types.ObjectId(params.actorId)
          : undefined,
      note: params.note,
      idempotencyKey: params.idempotencyKey,
      session,
    };
    const { applied } =
      points > 0
        ? await grantPoints({
            ...common,
            points,
            source: params.kind === "referral" ? "referral" : "adjustment",
          })
        : await clawbackPoints({ ...common, points: -points });
    if (applied) return points;

    // The same request written at once by another caller: its row stands.
    const again = await LoyaltyTransaction.findOne({
      idempotencyKey: params.idempotencyKey,
    })
      .session(session)
      .lean<{ points: number } | null>();
    return again?.points ?? 0;
  });
}

/**
 * Ensure a customer profile exists for the given userId.
 * Creates one with defaults if it doesn't exist, then runs an initial stats refresh.
 */
export async function ensureCustomerProfile(userId: string) {
  await connectDB();

  let profile = await CustomerProfile.findOne({ userId }).lean();
  if (!profile) {
    profile = (
      await CustomerProfile.create({ userId: new Types.ObjectId(userId) })
    ).toObject();
    // Backfill stats for users who may already have orders/reviews/wishlists
    await refreshCustomerStats(userId);
    profile = await CustomerProfile.findOne({ userId }).lean();
  }
  return profile;
}

/**
 * Recompute and update cached stats from source collections (Order, Review, Wishlist).
 * Called after order completion, review creation, wishlist changes, etc.
 * Uses aggregation pipelines for efficiency.
 */
export async function refreshCustomerStats(userId: string) {
  await connectDB();

  const userObjectId = new Types.ObjectId(userId);

  const [orderStats, reviewStats, wishlist] = await Promise.all([
    Order.aggregate([
      { $match: { customerId: userObjectId, ...COLLECTED_ORDER_MATCH } },
      ORDER_STATS_GROUP,
    ]),
    Review.aggregate([
      { $match: { userId: userObjectId } },
      {
        $group: {
          _id: null,
          totalReviews: { $sum: 1 },
          averageRating: { $avg: "$rating" },
        },
      },
    ]),
    Wishlist.findOne({ userId }),
  ]);

  const orderData = orderStats[0] || EMPTY_ORDER_STATS;
  const reviewData = reviewStats[0] || {
    totalReviews: 0,
    averageRating: null,
  };

  const stats: CustomerStats = {
    totalOrders: orderData.totalOrders,
    totalSpent: roundMoney(orderData.totalSpent),
    averageOrderValue: roundMoney(orderData.averageOrderValue),
    lastOrderDate: orderData.lastOrderDate,
    totalReviews: reviewData.totalReviews,
    averageRating: reviewData.averageRating
      ? Math.round(reviewData.averageRating * 10) / 10
      : undefined,
    totalWishlistItems: wishlist?.items?.length || 0,
  };

  // Upsert only when a real User backs the id. Historic guest orders point
  // customerId at the guest's cart, and the payment finalizers used to feed
  // that id straight in here — which is exactly what minted the phantom
  // customer rows the admin list counted but could never display.
  if (await User.exists({ _id: userObjectId })) {
    await CustomerProfile.findOneAndUpdate(
      { userId },
      { $set: { stats, lastActiveAt: new Date() } },
      { upsert: true },
    );
  }

  return stats;
}

/**
 * The guest twin of refreshCustomerStats: recompute the cached stats of an
 * email-keyed guest customer row from the orders placed under that email.
 * Reviews and wishlists require an account, so those figures stay zero.
 */
async function refreshGuestCustomerStats(email: string) {
  await connectDB();

  const guestEmail = normalizeGuestEmail(email);
  if (!guestEmail) return null;

  const [orderStats] = await Order.aggregate([
    { $match: { guestEmail, ...COLLECTED_ORDER_MATCH } },
    ORDER_STATS_GROUP,
  ]);
  const orderData = orderStats || EMPTY_ORDER_STATS;

  const stats: CustomerStats = {
    totalOrders: orderData.totalOrders,
    totalSpent: roundMoney(orderData.totalSpent),
    averageOrderValue: roundMoney(orderData.averageOrderValue),
    lastOrderDate: orderData.lastOrderDate,
    totalReviews: 0,
    averageRating: undefined,
    totalWishlistItems: 0,
  };

  await CustomerProfile.findOneAndUpdate(
    { isGuest: true, email: guestEmail },
    { $set: { stats, lastActiveAt: new Date() } },
    { upsert: true },
  );

  return stats;
}

/**
 * The guest twin for a shopper the till knew only by phone number: their
 * guest row owns the counter sales that carry its id (`posCustomerProfileId`).
 */
export async function refreshPosGuestCustomerStats(profileId: unknown) {
  await connectDB();

  const id = String(profileId ?? "");
  if (!Types.ObjectId.isValid(id)) return null;
  const _id = new Types.ObjectId(id);

  const [orderStats] = await Order.aggregate([
    { $match: { posCustomerProfileId: _id, ...COLLECTED_ORDER_MATCH } },
    ORDER_STATS_GROUP,
  ]);
  const orderData = orderStats || EMPTY_ORDER_STATS;

  const stats: CustomerStats = {
    totalOrders: orderData.totalOrders,
    totalSpent: roundMoney(orderData.totalSpent),
    averageOrderValue: roundMoney(orderData.averageOrderValue),
    lastOrderDate: orderData.lastOrderDate,
    totalReviews: 0,
    averageRating: undefined,
    totalWishlistItems: 0,
  };

  // Update only: the row is the customer, and a stats refresh is no reason
  // to bring one back that an admin deleted.
  await CustomerProfile.updateOne(
    { _id, isGuest: true },
    { $set: { stats, lastActiveAt: new Date() } },
  );

  return stats;
}

/**
 * Refresh the cached stats of whichever customer record owns an order — the
 * User-keyed profile for signed-in purchases, the email-keyed guest row for
 * guest checkouts. The payment finalizers call this instead of choosing a key
 * themselves, so a guest payment can never mint a profile under a cart id.
 *
 * A walk-in counter sale is filed under its CASHIER (`customerId === staffId`),
 * so it owns no customer's stats — refreshing them made a customer record out
 * of whoever was at the till. It counts for the guest the till took a phone
 * number from, when there was one, and for nobody otherwise.
 */
export async function refreshCustomerStatsForOrder(order: {
  customerId?: unknown;
  guestEmail?: string | null;
  channel?: string | null;
  staffId?: unknown;
  posCustomerProfileId?: unknown;
}) {
  const guestEmail = normalizeGuestEmail(order.guestEmail);
  if (guestEmail) return refreshGuestCustomerStats(guestEmail);
  if (order.posCustomerProfileId) {
    return refreshPosGuestCustomerStats(order.posCustomerProfileId);
  }
  if (
    order.channel === "pos" &&
    order.staffId &&
    String(order.customerId ?? "") === String(order.staffId)
  ) {
    return null;
  }
  if (!order.customerId) return null;
  const customerId = String(order.customerId);
  if (!Types.ObjectId.isValid(customerId)) return null;
  return refreshCustomerStats(customerId);
}

/**
 * Create or refresh the guest customer row for a checkout email — the
 * Shopify model, where every checkout leaves a customer record behind and an
 * account is an optional login on top of it. One row per email, however many
 * carts that shopper goes through. Callers only reach this for emails with no
 * registered account; checkout attaches those orders to the User instead.
 */
export async function upsertGuestCustomerProfile(params: {
  email: string;
  name?: string | null;
}) {
  await connectDB();

  const email = normalizeGuestEmail(params.email);
  if (!email) return;

  const set: Record<string, unknown> = { lastActiveAt: new Date() };
  const name = typeof params.name === "string" ? params.name.trim() : "";
  if (name) set.name = name;

  await CustomerProfile.updateOne(
    { isGuest: true, email },
    {
      $set: set,
      $setOnInsert: {
        loyaltyPoints: 0,
        lifetimePoints: 0,
        pendingLoyaltyPoints: 0,
        loyaltyTier: "bronze",
      },
    },
    { upsert: true },
  );
}

/**
 * Record a shopper's "email me with news and offers" from checkout.
 *
 * The tick-box used to reach nothing but the abandoned-checkout snapshot, so
 * the one shopper whose consent was kept was the one who walked away — and
 * with abandoned tracking switched off, the box wrote nowhere at all. This
 * puts it where the store actually reads consent from: the customer record,
 * signed in (by userId) or guest (by email, the same row the order's own
 * guest upsert uses).
 *
 * Consent only ever goes ON here. Leaving the box unticked is not a request to
 * be unsubscribed — a shopper who signed up months ago and buys again without
 * noticing the box would otherwise be dropped from the list by an order. The
 * way back out is the unsubscribe link and the account's own preferences.
 *
 * The write itself belongs to `setMarketingConsent`, which owns the state
 * machine; this only says what a ticked checkout box means.
 */
export async function recordCheckoutMarketingConsent(params: {
  accepted?: boolean;
  /** The signed-in shopper, or the account a guest email resolved to. */
  userId?: string | null;
  /** The email a guest checked out under, when there is no account. */
  guestEmail?: string | null;
  /** The order the box was ticked on, kept with the consent for audits. */
  sourceOrderId?: string | null;
  /** The delivery country — what decides whether a pre-tick was lawful there. */
  sourceCountry?: string | null;
  ip?: string | null;
  /**
   * The store asks shoppers to confirm by email. They stay `pending` — not a
   * subscriber, not mailed — until they open the link.
   */
  doubleOptIn?: boolean;
}): Promise<MarketingConsentResult | null> {
  if (params.accepted !== true) return null;

  return setMarketingConsent({
    state: params.doubleOptIn
      ? MARKETING_CONSENT_STATE.PENDING
      : MARKETING_CONSENT_STATE.SUBSCRIBED,
    optInLevel: params.doubleOptIn
      ? MARKETING_OPT_IN_LEVEL.CONFIRMED
      : MARKETING_OPT_IN_LEVEL.SINGLE,
    source: MARKETING_CONSENT_SOURCE.CHECKOUT,
    userId: params.userId,
    guestEmail: params.guestEmail,
    sourceOrderId: params.sourceOrderId,
    sourceCountry: params.sourceCountry,
    ip: params.ip,
    // The shopper is becoming a customer with this order, so the row may not
    // exist yet.
    createIfMissing: true,
  });
}

/**
 * The text-message twin of the box above: "Text me with news and offers",
 * shown instead of the email one when the shopper's contact is a number.
 *
 * Its own record, because agreeing to email is not agreeing to be texted, and
 * keyed on the number when that is all the shopper gave — an email-keyed row
 * cannot hold the consent of someone who left no email.
 */
export async function recordCheckoutSmsConsent(params: {
  accepted?: boolean;
  userId?: string | null;
  guestEmail?: string | null;
  /** E.164, resolved by the caller from the delivery country. */
  phone?: string | null;
  sourceOrderId?: string | null;
  sourceCountry?: string | null;
  ip?: string | null;
}) {
  if (params.accepted !== true) return;
  // Nothing to text, nothing to record.
  if (!params.phone) return;

  await setMarketingConsent({
    channel: MARKETING_CHANNEL.SMS,
    state: MARKETING_CONSENT_STATE.SUBSCRIBED,
    optInLevel: MARKETING_OPT_IN_LEVEL.SINGLE,
    source: MARKETING_CONSENT_SOURCE.CHECKOUT,
    userId: params.userId,
    guestEmail: params.guestEmail,
    phone: params.phone,
    sourceOrderId: params.sourceOrderId,
    sourceCountry: params.sourceCountry,
    ip: params.ip,
    createIfMissing: true,
  });
}

/**
 * Fold a shopper's guest history into their account, keyed by email — the
 * Shopify "account activation" moment. Orders placed as a guest under this
 * email are relinked to the User, quote requests sent while signed out are
 * attached to it, and the guest customer row either becomes the account's
 * profile (userId attached, guest identity cleared) or, when a profile already
 * exists, donates its loyalty balance and is retired.
 *
 * Only for an account that has PROVEN the email (`emailVerified`) — callers
 * check. Anyone can sign up under someone else's address; with the claim
 * behind "not required" or a grace period, doing so handed over that
 * shopper's orders, addresses and points. For the same reason nothing is
 * claimed by phone: a number on a profile is typed, never confirmed, so a
 * guest row keyed on one stays a guest row.
 *
 * Runs on session creation, so it must be cheap when there is nothing to
 * claim: one indexed read and two indexed no-op updateManys, in one round
 * trip.
 */
export async function claimGuestCustomerData(userId: string, email: string) {
  await connectDB();

  const guestEmail = normalizeGuestEmail(email);
  if (!guestEmail || !Types.ObjectId.isValid(userId)) return;
  const userObjectId = new Types.ObjectId(userId);

  // Quote requests are claimed here rather than resolved by email at read
  // time: lib/quotes/quote-offer.ts hands out a price only to a userId, and
  // that is what keeps a merchant's negotiated number off any account that
  // merely typed the same address into a contact form.
  const [guestProfile, linkedOrders, linkedQuotes] = await Promise.all([
    CustomerProfile.findOne({ isGuest: true, email: guestEmail }).lean(),
    Order.updateMany(
      { guestEmail, customerId: { $ne: userObjectId } },
      { $set: { customerId: userObjectId } },
    ),
    QuoteRequest.updateMany(
      { email: guestEmail, userId: { $exists: false } },
      { $set: { userId: userObjectId } },
    ),
    // A guest order placed under a referral attribution tracked this email
    // (`ensureGuestReferralFromAttribution`) before any account existed; bind
    // it now. One more cheap indexed read in the common case (nothing to
    // bind) — `bindGuestReferralToUser` makes that check itself. Dynamically
    // imported: this function runs on every session creation, and a new
    // static import here is a blast-radius risk against the many tests that
    // narrowly mock `@/models` for THIS call, the same lesson P1-2's
    // commission engine drew for `lib/rewards/order-rewards.ts`.
    import("@/lib/referral/referral")
      .then(({ bindGuestReferralToUser }) => bindGuestReferralToUser(userId, guestEmail))
      .catch((err) => console.error("Failed to bind a guest referral:", err)),
  ]);

  if (
    !guestProfile &&
    linkedOrders.modifiedCount === 0 &&
    linkedQuotes.modifiedCount === 0
  ) {
    return;
  }

  // The returns the store opened on those orders go with them: a guest had no
  // account to see one in. Found by the orders' ids, which are indexed, and
  // only when orders moved — a session with nothing to claim pays nothing.
  if (linkedOrders.modifiedCount > 0) {
    const claimedOrders = await Order.find({ guestEmail, customerId: userObjectId })
      .select("_id")
      .lean<Array<{ _id: Types.ObjectId }>>();
    await ReturnRequest.updateMany(
      {
        orderId: { $in: claimedOrders.map((order) => order._id) },
        customerId: { $ne: userObjectId },
      },
      { $set: { customerId: userObjectId } },
    );
  }

  if (guestProfile) {
    await absorbGuestProfile(guestProfile, userObjectId);
  }

  await refreshCustomerStats(userId);
}

/**
 * The account a guest checkout under this email is filed under: a shopper's
 * account whose owner has proven the address. Anything else — no account, an
 * unverified one, a seller's or a team member's — keeps the order a guest
 * order, which the claim above hands over once the address is proven.
 * Attaching it to whichever account merely carried the address gave the
 * order, with its delivery address, to whoever registered that address first.
 */
export async function findAccountForGuestCheckout(
  email: string,
): Promise<{ _id: Types.ObjectId } | null> {
  const guestEmail = normalizeGuestEmail(email);
  if (!guestEmail) return null;
  const account = await User.findOne({
    email: guestEmail,
    emailVerified: true,
    role: USER_ROLES.CUSTOMER,
  })
    .select("_id role roles")
    .lean<{ _id: Types.ObjectId; role?: string; roles?: string[] } | null>();
  return account && isCustomerAccount(account) ? { _id: account._id } : null;
}

/**
 * Whether this email is the login of an admin, team member or seller — an
 * account that may not buy from the storefront, so a guest may not check out
 * under its email either. Matched by email alone: a phone number is typed,
 * never confirmed, and one household often shares it.
 */
export async function isStaffAccountEmail(email: unknown): Promise<boolean> {
  const guestEmail = normalizeGuestEmail(email);
  if (!guestEmail) return false;
  const account = await User.exists({
    email: guestEmail,
    ...NON_CUSTOMER_ACCOUNT_FILTER,
  });
  return Boolean(account);
}

/**
 * Fold one guest row into the account: its balance, everything
 * `carryGuestProfileForward` decides is worth keeping, and then the row
 * itself. When the account has no profile yet the row simply becomes it.
 *
 * Folding into a profile that already exists is one transaction: the row is
 * deleted, its points are added to the account's, and its ledger rows are
 * re-pointed. Done as separate writes, a release or a refund landing between
 * them found the guest's points on a profile that was already gone (or not yet
 * on the account) and counted them twice or not at all.
 */
async function absorbGuestProfile(
  candidate: { _id: Types.ObjectId },
  userObjectId: Types.ObjectId,
) {
  const existing = await CustomerProfile.findOne({
    userId: userObjectId,
  }).lean();

  if (!existing) {
    // No profile yet — the guest row simply becomes the account's profile,
    // keeping its points, tags, and history. The User is the identity
    // source from here on, so the guest fields come off.
    await CustomerProfile.updateOne(
      { _id: candidate._id, isGuest: true },
      {
        $set: { userId: userObjectId },
        // `phone` comes off with the rest of the guest identity: the number
        // lives on the User from here, and leaving it would keep the row in
        // the guest phone index.
        $unset: { isGuest: "", email: "", phone: "", name: "" },
      },
    );
    return;
  }

  // The signup hook already gave the account a profile — move the guest
  // balance across and retire the guest row, re-deriving the tier from
  // the merged lifetime total.
  await withLoyaltyTransaction(async (session) => {
    const options = { session: session ?? undefined };
    // The row is taken first, and only its taker moves the balance: two
    // sign-ins at once (two tabs, a phone and a laptop) both found the row
    // and both added its points before either deleted it.
    const guestProfile = await CustomerProfile.findOneAndDelete(
      { _id: candidate._id, isGuest: true },
      options,
    ).lean<{
      _id: Types.ObjectId;
      loyaltyPoints?: number;
      lifetimePoints?: number;
      tierPoints?: number;
      pendingLoyaltyPoints?: number;
      loyaltyDebt?: number;
    } | null>();
    if (!guestProfile) return;
    const tierRules = await currentTierRules();
    await CustomerProfile.updateOne(
      { _id: existing._id },
      [
        {
          $set: {
            loyaltyPoints: {
              $add: [
                { $ifNull: ["$loyaltyPoints", 0] },
                guestProfile.loyaltyPoints || 0,
              ],
            },
            lifetimePoints: {
              $add: [
                { $ifNull: ["$lifetimePoints", 0] },
                guestProfile.lifetimePoints || 0,
              ],
            },
            // The guest's ledger rows follow into the account's window below,
            // so the points they earned there add to the account's.
            tierPoints: {
              $add: [
                { $ifNull: ["$tierPoints", { $ifNull: ["$lifetimePoints", 0] }] },
                guestProfile.tierPoints ?? guestProfile.lifetimePoints ?? 0,
              ],
            },
            pendingLoyaltyPoints: {
              $add: [
                { $ifNull: ["$pendingLoyaltyPoints", 0] },
                guestProfile.pendingLoyaltyPoints || 0,
              ],
            },
            loyaltyDebt: {
              $add: [
                { $ifNull: ["$loyaltyDebt", 0] },
                guestProfile.loyaltyDebt || 0,
              ],
            },
            lastActiveAt: "$$NOW",
          },
        },
        { $set: tierFieldsStage(tierSwitchExpression(tierRules, "$tierPoints")) },
      ],
      { updatePipeline: true, ...options },
    );
    // The guest row's LoyaltyTransaction history points at a profile id that
    // no longer exists (it was just deleted) — re-point it at the profile
    // that absorbed its balance, so the account's history still reads back.
    // The ledger is also how a release or a refund finds who an order's
    // points belong to, so this is what moves them with the balance.
    await LoyaltyTransaction.updateMany(
      { customerProfileId: guestProfile._id },
      { $set: { customerProfileId: existing._id } },
      options,
    );
    // The guest's spendable points are lots, and lots belong to a profile: they
    // move with the balance, or the account would hold points it cannot spend.
    await LoyaltyLot.updateMany(
      { profileId: guestProfile._id },
      { $set: { profileId: existing._id } },
      options,
    );
    // The unsubscribe token is unique across the collection, so it could
    // only follow once the row holding it was gone — which it now is.
    const { unsubscribeToken, ...carried } = carryGuestProfileForward(
      guestProfile as unknown as ProfileLike,
      existing as unknown as ProfileLike,
    );
    if (Object.keys(carried).length > 0) {
      await CustomerProfile.updateOne(
        { _id: existing._id },
        { $set: carried },
        options,
      );
    }
    if (unsubscribeToken) {
      // Guarded on the account still having none, so a token it minted in
      // the meantime is never overwritten by the retiring row's.
      await CustomerProfile.updateOne(
        { _id: existing._id, unsubscribeToken: { $exists: false } },
        { $set: { unsubscribeToken } },
        options,
      );
    }
  });
}

export interface GuestDuplicateReport {
  /** Guest rows whose email is also the email of a user account. */
  found: number;
  /** Folded into the account's own row. */
  merged: number;
  /** Left as they were, with the reason — one entry per row. */
  skipped: Array<{ email: string; reason: string }>;
}

/**
 * Folds the guest rows an account's own email has left behind into that
 * account's customer row, so a shopper is listed once.
 *
 * A guest row is made for an address with no account behind it — but a
 * storefront form (the footer's newsletter box, a Campaign Banner) used to
 * make one without looking, so a signed-out visit that typed a shopper's
 * email put a nameless guest, usually `pending` and with no orders, beside the
 * real customer. Those forms look first now; this clears what they left.
 *
 *  - A verified account takes the row the way sign-in does
 *    (`claimGuestCustomerData`): the orders and quotes under the email, the
 *    balance, consent, tags and notes.
 *  - An unverified one takes it only when nothing is filed under the email
 *    yet. Orders under an address its owner has not proven stay guest orders
 *    — the same rule sign-in keeps — and the row that goes with them stays.
 *  - An admin's, team member's or seller's email is not a customer to merge
 *    into; those rows are reported and left.
 *
 * Safe to re-run: a merged row is gone, and a skipped one is skipped again.
 */
export async function mergeGuestRowsIntoAccounts(options: {
  apply: boolean;
}): Promise<GuestDuplicateReport> {
  await connectDB();
  const report: GuestDuplicateReport = { found: 0, merged: 0, skipped: [] };

  const guests = await CustomerProfile.find({
    isGuest: true,
    email: { $type: "string" },
  })
    .select("_id email")
    .lean<Array<{ _id: Types.ObjectId; email: string }>>();
  if (guests.length === 0) return report;

  const accounts = await User.find({ email: { $in: guests.map((g) => g.email) } })
    .select("_id email emailVerified role roles")
    .lean<
      Array<{
        _id: Types.ObjectId;
        email: string;
        emailVerified?: boolean;
        role?: string;
        roles?: string[];
      }>
    >();
  const accountByEmail = new Map(accounts.map((a) => [a.email, a]));

  for (const guest of guests) {
    const account = accountByEmail.get(guest.email);
    if (!account) continue;
    report.found += 1;

    if (!isCustomerAccount(account)) {
      report.skipped.push({
        email: guest.email,
        reason: "the email belongs to an admin, team member or seller",
      });
      continue;
    }

    try {
      if (account.emailVerified) {
        if (options.apply) {
          await claimGuestCustomerData(String(account._id), guest.email);
        }
        report.merged += 1;
        continue;
      }

      const [hasOrders, hasQuotes] = await Promise.all([
        Order.exists({ guestEmail: guest.email }),
        QuoteRequest.exists({ email: guest.email, userId: { $exists: false } }),
      ]);
      if (hasOrders || hasQuotes) {
        report.skipped.push({
          email: guest.email,
          reason: "orders or quotes under the email wait for the account to verify it",
        });
        continue;
      }
      if (options.apply) await absorbGuestProfile(guest, account._id);
      report.merged += 1;
    } catch (error) {
      // One row's failure (a database without transactions, say) must not
      // hide what the rest of the list needs.
      report.skipped.push({
        email: guest.email,
        reason: `failed: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  return report;
}
