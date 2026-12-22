import "server-only";
import { Types, type ClientSession } from "mongoose";
import {
  LoyaltyLot,
  type ILoyaltyLot,
  type LoyaltyLotSource,
} from "@/models/loyalty-lot.model";

/**
 * Loyalty lots: granting points, spending them and putting them back.
 *
 * Built the way store credit is (lib/store-credit/store-credit.ts), because
 * the same two things have to hold. A spend takes lot by lot, soonest to expire
 * first, each with a conditional `$inc` — the guard that stops two checkouts
 * spending the same points and any lot going below nothing. And a lot is
 * granted once per `idempotencyKey`, so a release or a refund retried writes
 * nothing twice. Whole points only: nothing here rounds.
 *
 * None of it needs a transaction to be correct on its own; each caller decides
 * whether it runs inside one (`session`) and what to do when a spend finds less
 * than it asked for — a clawback owes the rest, a checkout gives everything back.
 */

export interface LotTaken {
  lotId: Types.ObjectId;
  points: number;
}

/** A lot whose end date has not come: one with no end date, or one still ahead. */
export const unexpiredLot = (now: Date) => ({
  $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
});

/** A lot that can still be spent: something left, and not expired. */
export const liveLot = (now: Date) => ({
  remaining: { $gt: 0 },
  ...unexpiredLot(now),
});

type LiveLot = { _id: Types.ObjectId; remaining: number; expiresAt?: Date | null; createdAt: Date };

/** The soonest to expire first; lots that never expire last; then the oldest. */
export function spendOrder<T extends LiveLot>(lots: T[]): T[] {
  return [...lots].sort((a, b) => {
    const ae = a.expiresAt ? new Date(a.expiresAt).getTime() : Number.POSITIVE_INFINITY;
    const be = b.expiresAt ? new Date(b.expiresAt).getTime() : Number.POSITIVE_INFINITY;
    if (ae !== be) return ae - be;
    const created = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return created !== 0 ? created : String(a._id).localeCompare(String(b._id));
  });
}

/**
 * Grant one lot. Idempotent on `idempotencyKey`: the same grant again finds the
 * first lot and writes nothing. Looked up before it is written rather than
 * caught after, because inside a transaction a duplicate-key error aborts the
 * whole transaction.
 */
export async function createLot(params: {
  profileId: Types.ObjectId;
  points: number;
  source: LoyaltyLotSource;
  orderId?: Types.ObjectId | null;
  referralId?: Types.ObjectId | null;
  expiresAt?: Date | null;
  idempotencyKey: string;
  session?: ClientSession | null;
}): Promise<{ lot: ILoyaltyLot; created: boolean }> {
  const points = Math.floor(Number(params.points) || 0);
  if (!(points > 0)) throw new Error("A loyalty lot must hold at least one point");
  const session = params.session ?? null;

  const existing = await LoyaltyLot.findOne({ idempotencyKey: params.idempotencyKey })
    .session(session)
    .lean<ILoyaltyLot | null>();
  if (existing) return { lot: existing, created: false };

  const [lot] = await LoyaltyLot.create(
    [
      {
        profileId: params.profileId,
        points,
        remaining: points,
        source: params.source,
        orderId: params.orderId ?? undefined,
        referralId: params.referralId ?? undefined,
        expiresAt: params.expiresAt ?? undefined,
        idempotencyKey: params.idempotencyKey,
      },
    ],
    { session: session ?? undefined },
  );
  return { lot: lot.toObject() as ILoyaltyLot, created: true };
}

/**
 * Take up to `points` from a profile's live lots. Never throws for want of
 * points: `short` is what could not be found, and the caller decides what that
 * means. A lot another spend has just taken from is read again, a few passes.
 */
export async function spendLots(params: {
  profileId: Types.ObjectId;
  points: number;
  session?: ClientSession | null;
  now?: Date;
}): Promise<{ taken: LotTaken[]; short: number }> {
  const session = params.session ?? null;
  const now = params.now ?? new Date();
  const taken: LotTaken[] = [];
  let left = Math.max(0, Math.floor(Number(params.points) || 0));

  for (let pass = 0; pass < 3 && left > 0; pass += 1) {
    const lots = spendOrder(
      await LoyaltyLot.find({ profileId: params.profileId, ...liveLot(now) })
        .select("_id remaining expiresAt createdAt")
        .session(session)
        .lean<LiveLot[]>(),
    );
    if (lots.length === 0) break;
    for (const lot of lots) {
      if (left <= 0) break;
      const take = Math.min(left, Math.floor(Number(lot.remaining) || 0));
      if (!(take > 0)) continue;
      const result = await LoyaltyLot.updateOne(
        { _id: lot._id, ...liveLot(now), remaining: { $gte: take } },
        { $inc: { remaining: -take } },
        { session: session ?? undefined },
      );
      if (result.modifiedCount !== 1) continue;
      const seen = taken.find((entry) => String(entry.lotId) === String(lot._id));
      if (seen) seen.points += take;
      else taken.push({ lotId: lot._id, points: take });
      left -= take;
    }
  }
  return { taken, short: left };
}

/**
 * Put points back into the lots they were taken from. A lot never holds more
 * than it was granted, so what does not fit — the lot was spent down and
 * topped up since, or is gone — is returned as `excess` for the caller to grant
 * as a lot of its own.
 */
export async function returnToLots(
  taken: ReadonlyArray<LotTaken>,
  session?: ClientSession | null,
  now: Date = new Date(),
): Promise<number> {
  let excess = 0;
  for (const { lotId, points } of taken) {
    // Not into a lot whose end date has passed: the expiry sweep takes what an
    // expired lot holds off the balance, and points put back into it would be
    // counted on the balance and never spendable.
    const result = await LoyaltyLot.updateOne(
      {
        _id: lotId,
        ...unexpiredLot(now),
        $expr: { $lte: [{ $add: ["$remaining", points] }, "$points"] },
      },
      { $inc: { remaining: points } },
      { session: session ?? undefined },
    );
    if (result.modifiedCount !== 1) excess += points;
  }
  return excess;
}

/** What a profile's live lots hold, and how many lots that is. */
export async function liveLotSummary(
  profileId: Types.ObjectId,
  options: { session?: ClientSession | null; now?: Date } = {},
): Promise<{ points: number; lots: number }> {
  const [row] = await LoyaltyLot.aggregate<{ points: number; lots: number }>(
    [
      { $match: { profileId, ...liveLot(options.now ?? new Date()) } },
      { $group: { _id: null, points: { $sum: "$remaining" }, lots: { $sum: 1 } } },
    ],
    { session: options.session ?? undefined },
  );
  return { points: Math.max(0, Math.floor(row?.points ?? 0)), lots: row?.lots ?? 0 };
}

/**
 * What a profile's lots still hold, expired or not, and how many lots that is.
 *
 * The figure a balance cache is checked against. A lot that has passed its end
 * date still sits in the cache until the expiry sweep takes it off, so measured
 * against the live lots alone the cache would read as higher than the lots
 * behind it, and an opening lot would be made for points that expired.
 */
export async function heldLotSummary(
  profileId: Types.ObjectId,
  options: { session?: ClientSession | null } = {},
): Promise<{ points: number; lots: number }> {
  const [row] = await LoyaltyLot.aggregate<{ points: number; lots: number }>(
    [
      { $match: { profileId, remaining: { $gt: 0 } } },
      { $group: { _id: null, points: { $sum: "$remaining" }, lots: { $sum: 1 } } },
    ],
    { session: options.session ?? undefined },
  );
  return { points: Math.max(0, Math.floor(row?.points ?? 0)), lots: row?.lots ?? 0 };
}

/** What a profile can spend now: what its live lots hold. */
export async function liveLotPoints(
  profileId: Types.ObjectId,
  options: { session?: ClientSession | null; now?: Date } = {},
): Promise<number> {
  return (await liveLotSummary(profileId, options)).points;
}
