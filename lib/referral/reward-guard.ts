import "server-only";
import { Types } from "mongoose";
import { Referral } from "@/models/referral.model";
import { ReferralOrderGuard, ReferralRewardGuard } from "@/models/referral-reward-guard.model";
import { rewardedInLastYear } from "@/lib/referral/code";
import { financeQuery, financeSession } from "@/lib/finance/transaction";
import { StoreCreditTransaction } from "@/models/store-credit.model";
import { LoyaltyTransaction } from "@/models/loyalty-transaction.model";

/** Also protects legacy duplicate guest rows created before identity IDs were used. */
export async function claimReferralOrder(orderId: Types.ObjectId, referralId: Types.ObjectId) {
  // A reward issued before guards existed still owns its order permanently.
  if (await financeQuery(Referral.exists({ orderId, _id: { $ne: referralId }, status: { $in: ["rewarded", "revoked"] } }))) return false;
  try {
    const guard = await financeQuery(ReferralOrderGuard.findOneAndUpdate(
      { _id: orderId }, { $setOnInsert: { referralId } }, { upsert: true, returnDocument: "after" },
    )).lean();
    return String(guard?.referralId) === String(referralId);
  } catch (error) {
    if (financeSession() || (error as { code?: number }).code !== 11000) throw error;
    const guard = await ReferralOrderGuard.findById(orderId).lean();
    return String(guard?.referralId) === String(referralId);
  }
}

/** Free only an abandoned slot: a legacy, already-issued asset still counts. */
export async function releaseReferralReservation(referrerUserId: Types.ObjectId, referralId: Types.ObjectId) {
  const key = `referral:${String(referralId)}`;
  if (await financeQuery(StoreCreditTransaction.exists({ idempotencyKey: key }))) return;
  if (await financeQuery(LoyaltyTransaction.exists({ idempotencyKey: key }))) return;
  await financeQuery(ReferralRewardGuard.updateOne({ _id: referrerUserId }, {
    $pull: { reservations: { referralId: String(referralId) } },
  }));
}

async function pruneAbandonedReservations(referrerUserId: Types.ObjectId) {
  const guard = await financeQuery(ReferralRewardGuard.findById(referrerUserId)).lean();
  const ids = (guard?.reservations ?? []).map((row: { referralId: string }) => row.referralId)
    .filter((id: string) => Types.ObjectId.isValid(id));
  if (!ids.length) return;
  const terminal = await financeQuery(Referral.find({ _id: { $in: ids }, referrerUserId,
    status: { $in: ["rejected", "expired"] } })).select("_id").lean();
  for (const row of terminal) await releaseReferralReservation(referrerUserId, row._id);
}

/** Atomically reserve a yearly slot across workers, allowing the same reward's retry. */
export async function reserveReferralReward(referrerUserId: Types.ObjectId, referralId: string, cap: number) {
  const now = new Date();
  const since = new Date(now.getTime() - 365 * 86400000);
  await pruneAbandonedReservations(referrerUserId);
  const rewarded = await financeQuery(Referral.find({ referrerUserId, ...rewardedInLastYear(now) })).select("_id").lean();
  const rewardedIds = rewarded.map(row => String(row._id));
  try {
    await financeQuery(ReferralRewardGuard.updateOne({ _id: referrerUserId }, { $setOnInsert: { reservations: [] } }, { upsert: true }));
  } catch (error) {
    if (financeSession() || (error as { code?: number }).code !== 11000) throw error;
  }
  const live = { $filter: { input: { $ifNull: ["$reservations", []] }, as: "r", cond: { $gte: ["$$r.at", since] } } };
  const ids = { $setUnion: [rewardedIds, { $map: { input: live, as: "r", in: "$$r.referralId" } }] };
  const reserved = await financeQuery(ReferralRewardGuard.findOneAndUpdate({
    _id: referrerUserId,
    $expr: { $or: [{ $in: [referralId, ids] }, { $lt: [{ $size: ids }, cap] }] },
  }, [{ $set: { reservations: { $concatArrays: [
    { $filter: { input: live, as: "r", cond: { $ne: ["$$r.referralId", referralId] } } },
    [{ referralId, at: now }],
  ] } } }], { returnDocument: "after" })).lean();
  return Boolean(reserved);
}
