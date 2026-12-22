import "server-only";
import { Types, type ClientSession } from "mongoose";
import {
  Coupon,
  Order,
  Referral,
  REFERRAL_STATUS,
  type IReferral,
  User,
  getSettingsLean,
} from "@/models";
import { normalizeGuestEmail, ensureCustomerProfile } from "@/lib/customers/customer";
import { issueLoyaltyPoints } from "@/lib/customers/customer";
import { getReferralSettings } from "@/lib/referral/settings";
import { scoreReferral, decide as decideReferralFraud, type ScoreableOrder } from "@/lib/referral/fraud";
import { isNewCustomer } from "@/lib/referral/identity";
import {
  isRewardHoldOver,
  estimatedRewardHoldUntil,
  type RewardHoldOrderLike,
} from "@/lib/rewards/hold";
import { rewardableAmount, type RewardableOrderLike } from "@/lib/rewards/rewardable-amount";
import { refundedMerchandise } from "@/lib/rewards/refunded-merchandise";
import { issueStoreCredit, expireStoreCredit } from "@/lib/store-credit/store-credit";
import { ConflictError, ValidationError } from "@/lib/api/errors";
import {
  notifyReferralRewarded,
  notifyReferralRefundCancelled,
} from "@/lib/referral/referral-notify";
import { notifyAdminsReferralNeedsReview } from "@/lib/notifications/notifications";
import { referralIdentityId } from "@/lib/referral/identity-id";
import { isReferralCodeOpen, isReferralOwnerEligible } from "@/lib/referral/code";
import { claimReferralOrder, reserveReferralReward, releaseReferralReservation } from "@/lib/referral/reward-guard";
import { financeQuery, financeSession, financeTransaction, inFinanceSession, afterFinanceCommit } from "@/lib/finance/transaction";
import { StoreCreditTransaction } from "@/models/store-credit.model";
import { LoyaltyTransaction } from "@/models/loyalty-transaction.model";

/**
 * Referral reward lifecycle (P2-3): the friend's first paid order moves a
 * `signed_up` Referral forward, a refund can still cancel it before the hold,
 * and `releaseDueRewards` turns a cleared `pending` Referral into money or
 * points for the referrer — the same hold loyalty and affiliate commission
 * already wait out (D5), so the three can never disagree about whether an
 * order is final.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The order fields every function below needs — loyalty's own release query
 * selects the same set for `isRewardHoldOver`, plus `shippingAddress` and
 * `checkoutAttemptId` for `scoreReferral`'s own same-address/same-IP signals
 * (P2-2's real fraud module; not needed by anything else in this file).
 */
const REFERRAL_ORDER_SELECT =
  "_id customerId guestEmail currency attribution total refundedTotal subOrders loyalty paymentStatus paymentMethod channel stripePaymentIntentId paymentCustody preorderOutstandingAmount preorderBalancePaidAt returnTerms createdAt status items shippingAddress checkoutAttemptId";

type ReferralOrderLike = RewardHoldOrderLike &
  RewardableOrderLike &
  ScoreableOrder & {
    _id: Types.ObjectId;
    customerId?: unknown;
    guestEmail?: string | null;
    attribution?: {
      program?: string;
      trackingCodeId?: Types.ObjectId;
      ownerUserId?: Types.ObjectId;
      rejectedReason?: string;
    } | null;
  };

/** The friend's existing `signed_up` Referral for this order's buyer, by account or by guest email. */
async function findSignedUpReferral(order: ReferralOrderLike): Promise<IReferral | null> {
  const guestEmail = normalizeGuestEmail(order.guestEmail ?? null);
  if (guestEmail) {
    return financeQuery(Referral.findOne({
      refereeEmailNorm: guestEmail,
      status: REFERRAL_STATUS.SIGNED_UP,
    }));
  }
  if (order.customerId && Types.ObjectId.isValid(String(order.customerId))) {
    return financeQuery(Referral.findOne({
      refereeUserId: order.customerId,
      status: REFERRAL_STATUS.SIGNED_UP,
    }));
  }
  return null;
}

/**
 * A Referral the order's own attribution implies but that nothing created
 * yet: only one guest checkout path
 * (`createOrder`) builds the stub itself; every other payment method reaches
 * here instead, since this hook fires from all of them.
 */
async function createReferralFromAttribution(
  order: ReferralOrderLike,
): Promise<IReferral | null> {
  const attribution = order.attribution;
  if (!attribution || attribution.program !== "referral" || attribution.rejectedReason) {
    return null;
  }
  if (!attribution.trackingCodeId || !attribution.ownerUserId) return null;

  const guestEmail = normalizeGuestEmail(order.guestEmail ?? null);
  if (await financeQuery(Referral.exists({
    $or: [
      ...(guestEmail ? [{ refereeEmailNorm: guestEmail }] : []),
      ...(order.customerId ? [{ refereeUserId: order.customerId }] : []),
    ],
  }))) return findSignedUpReferral(order);
  if (!(await isReferralCodeOpen(attribution.ownerUserId))) return null;
  const base = {
    referrerUserId: attribution.ownerUserId,
    trackingCodeId: attribution.trackingCodeId,
    status: REFERRAL_STATUS.SIGNED_UP,
  };

  try {
    if (guestEmail) {
      return (await Referral.create([{ ...base, _id: referralIdentityId(guestEmail), refereeEmailNorm: guestEmail }], { session: financeSession() }))[0];
    }
    if (order.customerId && Types.ObjectId.isValid(String(order.customerId))) {
      return (await Referral.create([{
        ...base, refereeUserId: new Types.ObjectId(String(order.customerId)),
      }], { session: financeSession() }))[0];
    }
    return null;
  } catch (error) {
    // Lost a race with another order under the same email/account, or with
    // `ensureGuestReferralFromAttribution` — read back whichever row won.
    if (financeSession() || (error as { code?: number }).code !== 11000) throw error;
    return findSignedUpReferral(order);
  }
}

/**
 * Whether this paid order is the buyer's first — no earlier paid or delivered
 * order under their account or email, the same test a claim makes. A referral
 * link only earns on a new customer: an existing customer who shops through
 * one would otherwise earn the referrer a reward for a sale the store already
 * had. A guest order's `customerId` is its cart id, so the guest email decides.
 */
async function isBuyersFirstOrder(order: ReferralOrderLike): Promise<boolean> {
  const guestEmail = normalizeGuestEmail(order.guestEmail ?? null);
  const userId =
    !guestEmail && order.customerId && Types.ObjectId.isValid(String(order.customerId))
      ? String(order.customerId)
      : null;
  const user = userId ? await User.findById(userId).select("email phone").lean<{ email?: string; phone?: string } | null>() : null;
  return isNewCustomer({ userId, email: guestEmail ?? user?.email,
    phone: order.shippingAddress?.phone || user?.phone, excludeOrderId: order._id });
}

/**
 * `onOrderPaid`'s referral half: advance the friend's Referral on their first
 * paid order. A Referral already past `signed_up` (another call for the same
 * order already advanced it, or it was never the friend's first order) is
 * left untouched — this function is safe to call on every `onOrderPaid`, not
 * only the friend's.
 */
export async function advanceReferralOnOrderPaid(orderId: string): Promise<void> {
  const order = await financeQuery(Order.findById(orderId)).select(REFERRAL_ORDER_SELECT).lean<ReferralOrderLike>();
  if (!order || !["paid", "partially_refunded", "refunded"].includes(order.paymentStatus ?? "")) return;
  if (await financeQuery(Referral.exists({ orderId: order._id, status: { $ne: REFERRAL_STATUS.SIGNED_UP } }))) return;

  const settings = await getReferralSettings();

  let referral = await findSignedUpReferral(order);
  const existing = Boolean(referral);
  if (!referral) {
    if (!settings.enabled) return;
    const attribution = order.attribution;
    if (attribution?.program !== "referral" || attribution.rejectedReason) return;
    // No claim came first: an existing customer who bought through the link
    // is not a referral at all, so no row is made — the referrer is not even
    // told this person shops here.
    if (!(await isBuyersFirstOrder(order))) return;
    referral = await createReferralFromAttribution(order);
  }
  if (!referral || referral.status !== REFERRAL_STATUS.SIGNED_UP) return;

  // Claimed (or a guest stub) but this is not their first order after all.
  if (existing && !(await isBuyersFirstOrder(order))) {
    await financeQuery(Referral.updateOne(
      { _id: referral._id, status: REFERRAL_STATUS.SIGNED_UP },
      {
        $set: {
          orderId: order._id,
          status: REFERRAL_STATUS.REJECTED,
          fraud: { score: 0, signals: ["not_new_customer"], decision: "deny" },
        },
      },
    ));
    return;
  }

  const { score, signals } = await scoreReferral(referral, order);
  const decision = decideReferralFraud(score, settings);

  const nextStatus =
    decision === "deny" ? REFERRAL_STATUS.REJECTED : REFERRAL_STATUS.PENDING;
  const storeSettings = await getSettingsLean();
  const holdUntil = estimatedRewardHoldUntil(order, storeSettings) ?? undefined;

  await financeQuery(Referral.updateOne(
    { _id: referral._id, status: REFERRAL_STATUS.SIGNED_UP },
    {
      $set: {
        orderId: order._id,
        status: nextStatus,
        fraud: { score, signals, decision },
        ...(nextStatus === REFERRAL_STATUS.PENDING && holdUntil ? { holdUntil } : {}),
      },
    },
  ));

  if (decision === "review") {
    // Self-catches and logs; never rejects.
    const notify = () => notifyAdminsReferralNeedsReview({ referralId: String(referral._id), score, at: new Date() });
    if (!financeSession()) await notify();
    else afterFinanceCommit(async () => { await notify(); });
  }
}

/**
 * `onOrderRefundsChanged`'s referral half: a pending Referral is rejected
 * when its order is fully refunded, or when what remains of its rewardable
 * amount drops below the friend's own minimum-order threshold — the same
 * amount that qualified the friend's discount in the first place no longer
 * clears it after the refund.
 */
export async function rejectReferralOnRefundChange(orderId: string, session?: ClientSession): Promise<boolean> {
  if (session && session !== financeSession()) return inFinanceSession(session, () => rejectReferralOnRefundChange(orderId));
  if (!financeSession()) return financeTransaction("referral:refund", () => rejectReferralOnRefundChange(orderId));
  const referral = await financeQuery(Referral.findOne({
    orderId: new Types.ObjectId(orderId),
    status: REFERRAL_STATUS.PENDING,
  }));
  if (!referral) return false;

  const order = await financeQuery(Order.findById(orderId))
    .select("currency subOrders paymentStatus")
    .lean<RewardableOrderLike & { paymentStatus?: string }>();
  if (!order) return false;

  const fullyRefunded = order.paymentStatus === "refunded";
  const rewardable = rewardableAmount(order);
  const refundedMerch = await refundedMerchandise(orderId);
  const remaining = rewardable - refundedMerch;

  const settings = await getReferralSettings();
  const currency = String(order.currency || "").toUpperCase();
  const minOrder = settings.friendDiscount.minOrderByCurrency[currency] ?? 0;

  if (!fullyRefunded && (refundedMerch <= 0 || remaining >= minOrder)) return false;

  const claim = await financeQuery(Referral.updateOne(
    { _id: referral._id, status: REFERRAL_STATUS.PENDING },
    {
      $set: {
        status: REFERRAL_STATUS.REJECTED,
        "fraud.decision": "deny",
        "fraud.signals": [...(referral.fraud?.signals || []), "order_refunded"],
      },
    },
  ));
  if (claim.matchedCount === 1) {
    await releaseReferralReservation(referral.referrerUserId, referral._id as Types.ObjectId);
    // One notice, on the channels Settings → Notifications → Referrals allows.
    afterFinanceCommit(() => notifyReferralRefundCancelled(referral).catch((error) =>
      console.error("Failed to tell a referrer their friend's refund cancelled a reward:", error),
    ));
  }
  return true;
}

/**
 * The hourly release pass (same cron as loyalty's `releaseDueRewards`, D5): a
 * `pending` Referral whose order has cleared the reward hold and whose fraud
 * decision is `auto` is rewarded — credit or points, D7/D8. A Referral still
 * `review` waits for an admin; `deny` should never be `pending` at all (a
 * defensive skip, not a path this function expects to use).
 */
export async function releaseDueReferralRewards(
  options: { limit?: number } = {},
): Promise<{ checked: number; rewarded: number }> {
  const limit = options.limit ?? 500;
  const now = new Date();

  const candidates = await Referral.find({
    status: REFERRAL_STATUS.PENDING,
    "fraud.decision": "auto",
    $or: [{ holdUntil: { $lte: now } }, { holdUntil: { $exists: false } }],
  })
    .sort({ lastRewardCheckAt: 1, _id: 1 })
    .limit(limit)
    .lean<IReferral[]>();
  if (candidates.length === 0) return { checked: 0, rewarded: 0 };

  const [settings, storeSettings] = await Promise.all([getReferralSettings(), getSettingsLean()]);
  let rewarded = 0;

  for (const referral of candidates) {
    if (referral.fraud?.decision !== "auto") continue;

    // Give every examined row a later turn, even if its order/configuration is missing.
    await Referral.updateOne({ _id: referral._id, status: REFERRAL_STATUS.PENDING },
      { $set: { lastRewardCheckAt: now } });
    if (!referral.orderId) continue;
    if (await rejectReferralOnRefundChange(String(referral.orderId))) continue;
    const order = await Order.findById(referral.orderId).select(REFERRAL_ORDER_SELECT).lean<ReferralOrderLike>();
    if (!order) continue;
    if (!isRewardHoldOver(order, storeSettings, now)) continue;

    try {
      const issued = await issueReferralReward(referral, settings);
      if (issued) rewarded += 1;
    } catch (error) {
      console.error("Referral: failed to issue a reward; left pending for retry", String(referral._id), error);
    }
  }

  return { checked: candidates.length, rewarded };
}

async function issueReferralReward(
  candidate: IReferral,
  settings: Awaited<ReturnType<typeof getReferralSettings>>,
): Promise<boolean> {
  // Profile creation is not a financial movement. Do it before opening the
  // snapshot that the point grant must join.
  const profile = settings.rewardType === "points"
    ? await ensureCustomerProfile(String(candidate.referrerUserId)) : null;
  for (let attempt = 0; ; attempt++) {
    try {
      return await financeTransaction("referral:issue-reward", async () => {
        // Both admin decisions and refund rejection write this document.
        // Lock it before issuing any asset, and re-read eligibility inside
        // the same transaction as the credit/point movement and final status.
        const referral = await financeQuery(Referral.findOneAndUpdate({
          _id: candidate._id, status: REFERRAL_STATUS.PENDING, "fraud.decision": "auto",
        }, { $inc: { __v: 1 } }, { returnDocument: "after" })).lean<IReferral | null>();
        if (!referral?.orderId) return false;
        if (await rejectReferralOnRefundChange(String(referral.orderId))) return false;
        const order = await financeQuery(Order.findById(referral.orderId)).select(REFERRAL_ORDER_SELECT).lean<ReferralOrderLike | null>();
        if (!order || !isRewardHoldOver(order, await getSettingsLean(), new Date())) return false;
        const currency = String(order.currency || "").toUpperCase();
        const idempotencyKey = `referral:${String(referral._id)}`;
        // Recover an asset written by older code before its status save
        // failed. Its stored type/amount wins over today's settings.
        const credit = await financeQuery(StoreCreditTransaction.findOne({ idempotencyKey })).lean();
        const points = await financeQuery(LoyaltyTransaction.findOne({ idempotencyKey })).lean();
        if (credit && points) throw new ValidationError("This referral has conflicting reward evidence; review it before retrying");
        if (!credit && !points) {
          if (settings.rewardType === "points" ? !(settings.rewardPoints > 0 && profile) : !(settings.rewardByCurrency[currency] > 0)) return false;
          if (!(await isReferralOwnerEligible(referral.referrerUserId))) return false;
        }
        if (!(await claimReferralOrder(referral.orderId, referral._id as Types.ObjectId))) {
          await financeQuery(Referral.updateOne({ _id: referral._id, status: REFERRAL_STATUS.PENDING },
            { $set: { status: REFERRAL_STATUS.REJECTED, "fraud.decision": "deny" }, $addToSet: { "fraud.signals": "duplicate_order" } }));
          await releaseReferralReservation(referral.referrerUserId, referral._id as Types.ObjectId);
          return false;
        }
        const reserved = await reserveReferralReward(referral.referrerUserId, String(referral._id), settings.yearlyCap);
        if (!reserved && !credit && !points) return false;
        let reward: { type: "store_credit" | "points"; amount: number; currency?: string; storeCreditTxId?: Types.ObjectId; loyaltyTxId?: Types.ObjectId };
        if (points) {
          reward = { type: "points", amount: points.points, loyaltyTxId: points._id };
        } else if (!credit && settings.rewardType === "points") {
          const amount = await issueLoyaltyPoints({
            profileId: String(profile!._id), points: settings.rewardPoints, kind: "referral",
            countsTowardTier: false, idempotencyKey, referralId: String(referral._id),
          });
          const movement = await financeQuery(LoyaltyTransaction.findOne({ idempotencyKey })).select("_id").lean();
          reward = { type: "points", amount, loyaltyTxId: movement?._id };
        } else {
          const lot = credit ?? await issueStoreCredit({
            customerId: referral.referrerUserId, currency, amount: settings.rewardByCurrency[currency],
            expiresAt: new Date(Date.now() + settings.creditExpiryDays * DAY_MS),
            source: "referral_reward", orderId: referral.orderId, idempotencyKey,
          });
          reward = { type: "store_credit", amount: lot.amount, currency: lot.currency, storeCreditTxId: lot._id };
          afterFinanceCommit(async () => {
            try {
              const { postStoreCreditEvent } = await import("@/lib/finance/post-events");
              await postStoreCreditEvent(lot);
            } catch (error) { console.error("Referral: failed to post a reward's store credit to the ledger", error); }
          });
        }
        const claim = await financeQuery(Referral.updateOne({ _id: referral._id, status: REFERRAL_STATUS.PENDING, "fraud.decision": "auto" },
          { $set: { status: REFERRAL_STATUS.REWARDED, reward: { ...reward, issuedAt: credit?.createdAt ?? points?.createdAt ?? new Date() } } }));
        if (!claim.matchedCount) throw new ConflictError("The referral decision changed before its reward could be issued");
        afterFinanceCommit(() => notifyReferralRewarded({ ...referral, reward }).catch(error =>
          console.error("Failed to tell a referrer their reward landed:", error)));
        return true;
      });
    } catch (error) {
      // Competing first guard upserts may lose on their unique _id; retry
      // only after the complete transaction has rolled back.
      if (financeSession() || attempt >= 2 || (error as { code?: number }).code !== 11000) throw error;
    }
  }
}

/**
 * Same cron: a `signed_up` Referral whose friend coupon expired unused. A
 * coupon that was used (even once) is left exactly where it is — spending it
 * is what moves the Referral to `ordered` through `advanceReferralOnOrderPaid`,
 * not this sweep.
 */
export async function expireStaleReferrals(limit = 500): Promise<number> {
  const now = new Date();
  // Apply the expiry predicate before the limit; live coupons must not occupy the batch.
  const candidates = await Referral.aggregate<{ _id: Types.ObjectId; couponId: Types.ObjectId }>([
    { $match: { status: REFERRAL_STATUS.SIGNED_UP, couponId: { $exists: true } } },
    { $lookup: { from: Coupon.collection.name, localField: "couponId", foreignField: "_id", as: "coupon" } },
    { $unwind: "$coupon" },
    { $match: { "coupon.endDate": { $lte: now }, "coupon.usedCount": { $not: { $gt: 0 } } } },
    { $sort: { "coupon.endDate": 1, _id: 1 } },
    { $limit: limit },
    { $project: { _id: 1, couponId: 1 } },
  ]);
  if (candidates.length === 0) return 0;

  const couponIds = candidates.map((row) => row.couponId).filter((id): id is Types.ObjectId => Boolean(id));
  const coupons = await Coupon.find({ _id: { $in: couponIds } })
    .select("_id endDate usedCount")
    .lean<Array<{ _id: Types.ObjectId; endDate?: Date; usedCount?: number }>>();
  const byId = new Map(coupons.map((coupon) => [String(coupon._id), coupon]));

  let expired = 0;
  for (const referral of candidates) {
    const coupon = referral.couponId ? byId.get(String(referral.couponId)) : null;
    if (!coupon) continue;
    if ((coupon.usedCount || 0) > 0) continue;
    if (!coupon.endDate || new Date(coupon.endDate).getTime() > now.getTime()) continue;

    const claim = await Referral.updateOne(
      { _id: referral._id, status: REFERRAL_STATUS.SIGNED_UP },
      { $set: { status: REFERRAL_STATUS.EXPIRED } },
    );
    if (claim.matchedCount === 1) expired += 1;
  }
  return expired;
}

interface ReviewContext {
  reviewedBy: string;
  note?: string;
}

/**
 * Admin revoke, after a reward already landed (audit-logged by the caller):
 * the referral becomes `revoked`, so it is offered for revoke only once and
 * the referrer's list no longer reads "Rewarded" — but only the part the
 * referrer has not yet spent comes back. Store credit: the lot
 * `referral:<id>` minted is marked due now and swept by the same
 * `expireStoreCredit` the nightly expiry already uses, so a partial spend
 * since the reward landed is respected (only the remainder expires). Points:
 * a signed `adjustment` row takes back exactly what `referral:<id>` gave —
 * through the same atomic lot/debt movement every point adjustment uses.
 */
export async function revokeReferralReward(
  referralId: string,
  context: ReviewContext,
): Promise<IReferral> {
  if (!financeSession()) {
    const current = await Referral.findById(referralId).select("referrerUserId reward.type").lean();
    if (current?.reward?.type === "points") await ensureCustomerProfile(String(current.referrerUserId));
    return financeTransaction("referral:revoke", () => revokeReferralReward(referralId, context));
  }
  const referral = await financeQuery(Referral.findOneAndUpdate({ _id: referralId, status: REFERRAL_STATUS.REWARDED },
    { $inc: { __v: 1 } }, { returnDocument: "after" }));
  if (!referral) {
    throw new ValidationError("Only a rewarded referral can be revoked");
  }
  const idempotencyKey = `referral:${String(referral._id)}`;

  if (referral.reward?.type === "store_credit") {
    const lot = await financeQuery(StoreCreditTransaction.findOne({ idempotencyKey }))
      .select("_id remaining")
      .lean<{ _id: Types.ObjectId; remaining?: number } | null>();
    if (lot && (lot.remaining || 0) > 0) {
      const now = new Date();
      await financeQuery(StoreCreditTransaction.updateOne({ _id: lot._id }, { $set: { expiresAt: now } }));
      await expireStoreCredit({ now, lotId: lot._id });
    }
  } else if (referral.reward?.type === "points" && referral.reward.amount) {
    const { CustomerProfile } = await import("@/models/customer-profile.model");
    const profile = await financeQuery(CustomerProfile.findOne({ userId: referral.referrerUserId })).select("_id").lean();
    if (profile) {
      await issueLoyaltyPoints({
        profileId: String(profile._id),
        points: -referral.reward.amount,
        kind: "adjustment",
        countsTowardTier: false,
        idempotencyKey: `referral-revoke:${String(referral._id)}`,
        referralId: String(referral._id),
        note: context.note,
      });
    }
  }

  const updated = await financeQuery(Referral.findOneAndUpdate(
    { _id: referral._id, status: REFERRAL_STATUS.REWARDED },
    {
      $set: {
        status: REFERRAL_STATUS.REVOKED,
        "fraud.reviewedBy": context.reviewedBy,
        "fraud.reviewedAt": new Date(),
        "fraud.note": context.note,
      },
      $push: { "fraud.signals": "revoked_after_reward" },
    }, { returnDocument: "after" },
  ));
  if (!updated) throw new ConflictError("The referral status changed before revocation");
  return updated;
}
