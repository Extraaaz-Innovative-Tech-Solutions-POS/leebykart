import "server-only";
import { Types, type ClientSession } from "mongoose";
import { CustomerProfile } from "@/models";
import { connectDB } from "@/lib/db";
import { financeTransaction } from "@/lib/finance/transaction";
import { ValidationError } from "@/lib/api/errors";
import {
  applyBucketDeltas,
  currentLotExpiry,
  ensureLotsCoverBalance,
  negative,
  withLoyaltyTransaction,
  writeLedgerRow,
} from "@/lib/loyalty/balance";
import { loyaltyRestoreShare, type OrderStoreCredit } from "@/lib/store-credit/order-credit";
import {
  createLot,
  heldLotSummary,
  liveLotPoints,
  returnToLots,
  spendLots,
  type LotTaken,
} from "@/lib/loyalty/lots";

/**
 * Spending loyalty points on an order: the part of a credit hold that is paid
 * in points.
 *
 * Points ride the same hold as store credit (lib/store-credit/store-credit.ts):
 * taken when the checkout is held, spent when its order is paid, given back if it
 * never is. This module is what the hold calls for the points part, so the
 * credit engine stays one engine. The hold, ledger, lots and profile join the
 * same transaction: an interrupted spend or return can safely be retried.
 */

type IdLike = Types.ObjectId | string;

/** A return must not leave a ledger claim behind without its points. */
async function redemptionTransaction<T>(
  label: string,
  work: (session: ClientSession | null) => Promise<T>,
): Promise<T> {
  await connectDB();
  return financeTransaction(label, () => withLoyaltyTransaction(work));
}

/** A customer's loyalty profile id, or null when they have none yet. */
export async function loyaltyProfileId(userId: IdLike): Promise<Types.ObjectId | null> {
  if (!Types.ObjectId.isValid(String(userId))) return null;
  const profile = await CustomerProfile.findOne({ userId: new Types.ObjectId(String(userId)) })
    .select("_id")
    .lean<{ _id: Types.ObjectId } | null>();
  return profile?._id ?? null;
}

/** What a customer can spend now, for the quote a checkout shows. */
export async function spendablePoints(userId: IdLike): Promise<{
  profileId: Types.ObjectId | null;
  points: number;
  debt: number;
}> {
  if (!Types.ObjectId.isValid(String(userId))) return { profileId: null, points: 0, debt: 0 };
  const profile = await CustomerProfile.findOne({ userId: new Types.ObjectId(String(userId)) })
    .select("_id loyaltyPoints loyaltyDebt")
    .lean<{ _id: Types.ObjectId; loyaltyPoints?: number; loyaltyDebt?: number } | null>();
  if (!profile) return { profileId: null, points: 0, debt: 0 };
  const [live, held] = await Promise.all([liveLotPoints(profile._id), heldLotSummary(profile._id)]);
  // A balance older than lots has none behind it yet; it is given its opening
  // lot the first time it is spent (`takePointsForHold`), so it counts here.
  // What the cache holds beyond ALL the lots is that balance; the part behind
  // lots that have run past their end date is not spendable, whatever the
  // cache still says until the expiry sweep takes it off.
  const cache = Math.max(0, Math.floor(profile.loyaltyPoints ?? 0));
  return {
    profileId: profile._id,
    points: live + Math.max(0, cache - held.points),
    debt: Math.max(0, Math.floor(profile.loyaltyDebt ?? 0)),
  };
}

/**
 * Take points out of the lots for a hold, and record it. Refused, with
 * everything taken put back, when the customer owes points or does not hold
 * enough; a profile older than lots gets its opening lot first. Whole points,
 * soonest to expire first.
 *
 * The opening lot, the spend, the ledger row and the profile's cache are one
 * transaction where the database has them. They have to be: a balance is only
 * "older than its lots" when the cache reads higher than the lots hold, and a
 * spend that had taken the lots but not yet the cache looks exactly like that to
 * the checkout beside it — which would have opened a lot for points the first
 * had just spent.
 *
 * Keyed by the hold: a hold retried after a stop halfway finds its own row and
 * takes nothing more.
 */
export async function takePointsForHold(params: {
  customerId: IdLike;
  points: number;
  holdKey: string;
}): Promise<{ profileId: Types.ObjectId; lots: LotTaken[] }> {
  const points = Math.floor(Number(params.points) || 0);
  if (!(points > 0)) throw new ValidationError("Points to spend must be more than 0");
  const userId = String(params.customerId);
  const profile = Types.ObjectId.isValid(userId)
    ? await CustomerProfile.findOne({ userId: new Types.ObjectId(userId) })
        .select("_id")
        .lean<{ _id: Types.ObjectId } | null>()
    : null;
  if (!profile) throw new ValidationError("You don't have any points to spend");

  const outcome = await withLoyaltyTransaction(async (session) => {
    const { LoyaltyTransaction } = await import("@/models");
    const prior = await LoyaltyTransaction.findOne({ idempotencyKey: `redeem:${params.holdKey}` })
      .select("lots")
      .session(session)
      .lean<{ lots?: LotTaken[] } | null>();
    if (prior?.lots?.length) {
      const released = await LoyaltyTransaction.exists({
        idempotencyKey: `redeem-release:${params.holdKey}`,
      }).session(session);
      if (released) throw new ValidationError("This points hold was released. Start checkout again");
      return { kind: "taken" as const, lots: prior.lots };
    }

    const owing = await CustomerProfile.findById(profile._id)
      .select("loyaltyDebt")
      .session(session)
      .lean<{ loyaltyDebt?: number } | null>();
    if ((owing?.loyaltyDebt ?? 0) > 0) return { kind: "debt" as const };

    await ensureLotsCoverBalance(profile._id, session);
    const { taken, short } = await spendLots({ profileId: profile._id, points, session });
    if (short > 0) {
      // Not enough: what was found goes back inside the same transaction, so
      // nothing is left changed and nothing is written.
      await returnToLots(taken, session);
      return { kind: "short" as const };
    }
    const deltas = { available: negative(points) };
    await writeLedgerRow({
      customerProfileId: profile._id,
      kind: "redemption",
      points: negative(points),
      state: "available",
      countsTowardTier: false,
      deltas,
      lots: taken,
      idempotencyKey: `redeem:${params.holdKey}`,
      session,
    });
    await applyBucketDeltas(profile._id, deltas, session);
    return { kind: "taken" as const, lots: taken };
  });

  if (outcome.kind === "debt") {
    throw new ValidationError(
      "Spending points is closed until the points you owe from a refund are paid off",
    );
  }
  if (outcome.kind === "short") {
    throw new ValidationError("You don't have enough points for this order");
  }
  return { profileId: profile._id, lots: outcome.lots };
}

/** The hold now belongs to an order: the ledger row says which. */
export async function tieRedemptionToOrder(params: {
  holdKey: string;
  orderId: IdLike;
}): Promise<void> {
  const { LoyaltyTransaction } = await import("@/models");
  await LoyaltyTransaction.updateOne(
    { idempotencyKey: `redeem:${params.holdKey}`, orderId: { $exists: false } },
    { $set: { orderId: new Types.ObjectId(String(params.orderId)) } },
  );
}

/**
 * A held spend is given back — its checkout failed or was left: the points
 * return to the lots they came from. The ledger, lots and balance commit
 * together; a retry gives nothing twice. A lot that cannot take its share
 * back has the excess granted as a lot of its own.
 */
export async function giveBackHeldPoints(params: {
  profileId: IdLike;
  points: number;
  lots: ReadonlyArray<LotTaken>;
  holdKey: string;
}): Promise<void> {
  return redemptionTransaction("loyalty:return-held", async (session) => {
    const profileId = new Types.ObjectId(String(params.profileId));
    const applied = await writeLedgerRow({
      customerProfileId: profileId,
      kind: "redemption_release",
      points: params.points,
      state: "available",
      countsTowardTier: false,
      deltas: { available: params.points },
      lots: [...params.lots],
      idempotencyKey: `redeem-release:${params.holdKey}`,
      session,
    });
    if (!applied) return;
    const excess = await returnToLots(params.lots, session);
    if (excess > 0) {
      await createLot({
        profileId,
        points: excess,
        source: "restore",
        expiresAt: await currentLotExpiry(),
        idempotencyKey: `lot:redeem-release:${params.holdKey}`,
        session,
      });
    }
    await applyBucketDeltas(profileId, { available: params.points }, session);
  });
}

/**
 * Points paid for part of an order that was refunded go back as points. The
 * order records how much of its credit points paid and how many points that
 * was, so a partial refund returns the same share of them; the last part
 * returns whatever is left, so rounding never keeps a point. Keyed by the
 * refund's own row, so a retried refund returns them once.
 */
export async function restorePointsForRefund(params: {
  orderId: IdLike;
  /** What the refund pays back out of the points-paid part, in the store currency. */
  amount: number;
  refundKey: string;
}): Promise<{ points: number; amount: number }> {
  return redemptionTransaction("loyalty:restore-refund", async (session) => {
    const { Order } = await import("@/models");
    const orderId = new Types.ObjectId(String(params.orderId));
    const order = await Order.findById(orderId)
      .select("storeCredit")
      .session(session)
      .lean<{ storeCredit?: OrderStoreCredit } | null>();
    // What the order's points paid and how many points that was, and how much of
    // it is still to come back — the same share the refund itself was split by.
    const { points, amount } = loyaltyRestoreShare(
      order as { storeCredit?: OrderStoreCredit } | null,
      params.amount,
    );
    if (!(points > 0)) return { points: 0, amount: 0 };
    return giveRefundPointsBack({
      orderId,
      points,
      amount,
      refundKey: params.refundKey,
      countOnOrder: true,
      session,
    });
  });
}

/**
 * The same, for a refund whose share was worked out and counted on the order
 * when it was reserved (the business refund core): the figures are the
 * reservation's, so nothing is recomputed and the order is not counted again.
 */
export async function returnReservedPoints(params: {
  orderId: IdLike;
  points: number;
  /** What they paid, in the store currency. */
  amount: number;
  refundKey: string;
}): Promise<{ points: number; amount: number }> {
  const points = Math.floor(Number(params.points) || 0);
  if (!(points > 0)) return { points: 0, amount: 0 };
  return redemptionTransaction("loyalty:return-refund", (session) => giveRefundPointsBack({
    orderId: new Types.ObjectId(String(params.orderId)),
    points,
    amount: params.amount,
    refundKey: params.refundKey,
    countOnOrder: false,
    session,
  }));
}

async function giveRefundPointsBack(params: {
  orderId: Types.ObjectId;
  points: number;
  amount: number;
  refundKey: string;
  /** Add the refunded share to the order's own record of what has gone back. */
  countOnOrder: boolean;
  session: ClientSession | null;
}): Promise<{ points: number; amount: number }> {
  const { Order } = await import("@/models");
  const { StoreCreditTransaction } = await import("@/models/store-credit.model");
  const { orderId, points, amount, session } = params;

  const spend = await StoreCreditTransaction.findOne({
    orderId,
    type: "redeem",
    "loyalty.points": { $gt: 0 },
    status: { $ne: "released" },
  })
    .select("loyalty")
    .session(session)
    .lean<{
      loyalty?: { profileId: Types.ObjectId; lots: LotTaken[] };
    } | null>();
  const profileId = spend?.loyalty?.profileId;
  if (!profileId) return { points: 0, amount: 0 };

  const applied = await writeLedgerRow({
    customerProfileId: profileId,
    kind: "redemption_restore",
    points,
    state: "available",
    countsTowardTier: false,
    deltas: { available: points },
    orderId,
    idempotencyKey: `redeem-restore:${params.refundKey}`,
    session,
  });
  // Written before: a retried refund finds its own row and returns nothing more.
  if (!applied) return { points: 0, amount: 0 };

  if (params.countOnOrder) {
    await Order.updateOne(
      { _id: orderId },
      { $inc: { "storeCredit.loyaltyRefunded": amount, "storeCredit.loyaltyPointsRestored": points } },
      { session: session ?? undefined },
    );
  }
  // Back to the lots the order's points came from, in the order they were
  // taken; what a lot cannot hold becomes a lot of its own.
  let left = points;
  const back: LotTaken[] = [];
  for (const lot of spend?.loyalty?.lots ?? []) {
    if (left <= 0) break;
    const give = Math.min(left, lot.points);
    back.push({ lotId: lot.lotId, points: give });
    left -= give;
  }
  const excess = (await returnToLots(back, session)) + left;
  if (excess > 0) {
    await createLot({
      profileId,
      points: excess,
      source: "restore",
      orderId,
      expiresAt: await currentLotExpiry(),
      idempotencyKey: `lot:redeem-restore:${params.refundKey}`,
      session,
    });
  }
  await applyBucketDeltas(profileId, { available: points }, session);
  return { points, amount };
}
