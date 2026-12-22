import "server-only";
import { Types } from "mongoose";
import { CustomerProfile, getSettingsLean } from "@/models";
import { getSettings } from "@/models/settings.model";
import { LoyaltyLot } from "@/models/loyalty-lot.model";
import {
  applyBucketDeltas,
  negative,
  withLoyaltyTransaction,
  writeLedgerRow,
} from "@/lib/loyalty/balance";
import { loyaltyExpiryPolicy } from "@/lib/loyalty/expiry-rules";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { redeemPolicy } from "@/lib/loyalty/redeem";
import { notifyCustomerPointsExpiring } from "@/lib/notifications/notifications";
import { formatCurrency } from "@/lib/intl/money";

/**
 * Points ending: the sweep that takes expired lots off the balance, the reminder
 * sent before they do, and the question a customer asks — what is about to go.
 *
 * Expiry is per lot (lib/loyalty/expiry-rules.ts). Before the sweep reaches an
 * expired lot its points are already out of reach — a spend only takes from live
 * lots, and `spendablePoints` leaves them out — so the sweep is bookkeeping:
 * the ledger row that says what happened, and the profile's cache brought down
 * to what the customer can actually spend.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Take every lot past its end date off the balance, writing an expiry row for
 * what each still held. A lot that changed since it was read waits for the next
 * run.
 *
 * Claimed by the lot itself (`remaining` to 0 with the date still past), so two
 * runs never take the same points; the claim, the ledger row and the cache are
 * one transaction where the database has them.
 *
 * Waits while the store has loyalty switched off: customers can neither see nor
 * spend their points then, so none are taken from them. A lot whose date passed
 * meanwhile is taken by the first run after it is switched on again (a spend
 * already skips it, `liveLot`).
 */
export async function expireLoyaltyPoints(params: {
  now?: Date;
  limit?: number;
} = {}): Promise<{ lots: number; points: number }> {
  if (!isLoyaltyOn((await getSettingsLean())?.orders)) return { lots: 0, points: 0 };
  const now = params.now ?? new Date();
  const due = await LoyaltyLot.find({ remaining: { $gt: 0 }, expiresAt: { $lte: now } })
    .sort({ expiresAt: 1 })
    .limit(params.limit ?? 500)
    .select("_id")
    .lean<Array<{ _id: Types.ObjectId }>>();

  let lots = 0;
  let points = 0;
  for (const { _id } of due) {
    const taken = await withLoyaltyTransaction(async (session) => {
      // Read back what the lot held at the moment it was claimed, not what the
      // search above saw: a spend or a restore in between changed it.
      const claimed = await LoyaltyLot.findOneAndUpdate(
        { _id, remaining: { $gt: 0 }, expiresAt: { $lte: now } },
        { $set: { remaining: 0, expiredAt: now } },
        { returnDocument: "before", session: session ?? undefined },
      )
        .select("profileId remaining")
        .lean<{ profileId: Types.ObjectId; remaining: number } | null>();
      if (!claimed || !(claimed.remaining > 0)) return 0;

      const held = Math.floor(claimed.remaining);
      const deltas = { available: negative(held) };
      const written = await writeLedgerRow({
        customerProfileId: claimed.profileId,
        kind: "expiry",
        points: negative(held),
        state: "available",
        countsTowardTier: false,
        deltas,
        lots: [{ lotId: _id, points: held }],
        idempotencyKey: `expire:${String(_id)}`,
        session,
      });
      if (written) await applyBucketDeltas(claimed.profileId, deltas, session);
      return held;
    });
    if (taken > 0) {
      lots += 1;
      points += taken;
    }
  }
  return { lots, points };
}

export interface UpcomingExpiry {
  /** Points ending that day, all lots together. */
  points: number;
  /** The first moment of the day's lots. */
  expiresAt: Date;
}

/**
 * What is about to end for a profile, soonest first, lots ending the same day
 * together. Empty when nothing has an end date — which is every profile while
 * the store's expiry is off.
 */
export async function upcomingExpiries(
  profileId: Types.ObjectId | string,
  options: { now?: Date; limit?: number } = {},
): Promise<UpcomingExpiry[]> {
  const now = options.now ?? new Date();
  const lots = await LoyaltyLot.find({
    profileId: new Types.ObjectId(String(profileId)),
    remaining: { $gt: 0 },
    expiresAt: { $gt: now },
  })
    .sort({ expiresAt: 1 })
    .limit(200)
    .select("remaining expiresAt")
    .lean<Array<{ remaining: number; expiresAt: Date }>>();

  const days = new Map<string, UpcomingExpiry>();
  for (const lot of lots) {
    const at = new Date(lot.expiresAt);
    const day = at.toISOString().slice(0, 10);
    const found = days.get(day);
    if (found) found.points += lot.remaining;
    else days.set(day, { points: lot.remaining, expiresAt: at });
  }
  return [...days.values()].slice(0, Math.max(1, options.limit ?? 3));
}

/**
 * What is about to end for an account holder, for the account overview's "Needs
 * your attention": every point of theirs that ends within the store's reminder
 * window (the same window the reminder is sent in, all lots together) and when
 * the first of them does.
 *
 * Null when there is nothing to say. The overview shows exceptions, so a quiet
 * answer is the normal one: the programme is off, expiry is off, the store sends
 * no reminders (the page keeps quiet with them: it is a reminder too), the
 * shopper has no profile, or nothing ends that soon.
 */
export async function pointsEndingSoon(
  userId: string,
  options: { now?: Date } = {},
): Promise<UpcomingExpiry | null> {
  if (!Types.ObjectId.isValid(String(userId))) return null;
  const settings = await getSettingsLean();
  const policy = loyaltyExpiryPolicy(settings?.orders);
  if (!isLoyaltyOn(settings?.orders) || !policy.enabled || policy.reminderDays <= 0) return null;

  const profile = await CustomerProfile.findOne({ userId: new Types.ObjectId(String(userId)) })
    .select("_id")
    .lean<{ _id: Types.ObjectId } | null>();
  if (!profile) return null;

  const now = options.now ?? new Date();
  const horizon = new Date(now.getTime() + policy.reminderDays * DAY_MS);
  const lots = await LoyaltyLot.find({
    profileId: profile._id,
    remaining: { $gt: 0 },
    expiresAt: { $gt: now, $lte: horizon },
  })
    .sort({ expiresAt: 1 })
    .select("remaining expiresAt")
    .lean<Array<{ remaining: number; expiresAt: Date }>>();
  if (lots.length === 0) return null;
  return {
    points: lots.reduce((sum, lot) => sum + lot.remaining, 0),
    expiresAt: new Date(lots[0].expiresAt),
  };
}

/**
 * Tell customers whose points end within the reminder window, once per lot.
 * Every lot of the customer's in the window is counted in what the message
 * says; only lots not yet reminded start one, so a customer is not told again
 * until a new lot comes into the window.
 *
 * Only account holders are told: a guest's points have no login to spend them
 * from. Off with the programme, with expiry, and with a reminder of 0 days.
 */
export async function remindExpiringPoints(params: {
  now?: Date;
  limit?: number;
} = {}): Promise<{ profiles: number; lots: number }> {
  const settings = await getSettingsLean();
  const policy = loyaltyExpiryPolicy(settings?.orders);
  if (!isLoyaltyOn(settings?.orders) || !policy.enabled || policy.reminderDays <= 0) {
    return { profiles: 0, lots: 0 };
  }

  const now = params.now ?? new Date();
  const horizon = new Date(now.getTime() + policy.reminderDays * DAY_MS);
  // Guests keep their reminder eligibility in case they later claim their
  // points, but must not consume the batch before account holders are found.
  // Group first so one customer's many lots cannot fill the whole batch.
  const profiles = await LoyaltyLot.aggregate<{
    _id: Types.ObjectId;
    userId: Types.ObjectId;
  }>([
    { $match: {
      remaining: { $gt: 0 },
      expiresAt: { $gt: now, $lte: horizon },
      reminderSentAt: null,
    } },
    { $group: { _id: "$profileId" } },
    { $lookup: {
      from: CustomerProfile.collection.name,
      localField: "_id",
      foreignField: "_id",
      as: "profile",
    } },
    { $unwind: "$profile" },
    { $match: { "profile.userId": { $type: "objectId" } } },
    { $sort: { _id: 1 } },
    { $limit: Math.max(1, params.limit ?? 500) },
    { $project: { _id: 1, userId: "$profile.userId" } },
  ]);
  if (profiles.length === 0) return { profiles: 0, lots: 0 };

  const currency = String(settings?.general?.defaultCurrency || "USD").toUpperCase();
  const pointValue = redeemPolicy(settings?.orders).pointValue;
  // The whole document, for the channels and the mail's branding.
  const fullSettings = await getSettings();
  let toldProfiles = 0;
  let toldLots = 0;
  for (const profile of profiles) {
    // Every lot of theirs in the window, reminded before or not: the message is
    // about what is at stake, and a lot already told about is still at stake.
    const inWindow = await LoyaltyLot.find({
      profileId: profile._id,
      remaining: { $gt: 0 },
      expiresAt: { $gt: now, $lte: horizon },
    })
      .sort({ expiresAt: 1 })
      .select("_id remaining expiresAt reminderSentAt")
      .lean<
        Array<{
          _id: Types.ObjectId;
          remaining: number;
          expiresAt: Date;
          reminderSentAt?: Date | null;
        }>
      >();
    const unreminded = inWindow.filter((lot) => !lot.reminderSentAt);
    if (unreminded.length === 0) continue;

    // Claimed before the message goes: a run that dies after sending reminds
    // nobody twice, and one that dies before is retried by the next run only
    // for lots it did not get to.
    const claim = await LoyaltyLot.updateMany(
      { _id: { $in: unreminded.map((lot) => lot._id) }, reminderSentAt: null },
      { $set: { reminderSentAt: now } },
    );
    if (claim.modifiedCount === 0) continue;

    const totalPoints = inWindow.reduce((sum, lot) => sum + lot.remaining, 0);
    const first = inWindow[0];
    const key = `loyalty-expiry:${String(profile._id)}:${String(unreminded[0]._id)}`;
    try {
      // Through the admin's Notifications matrix (Customers → Points about to
      // expire), so a store can turn the in-app notice or the email off.
      await notifyCustomerPointsExpiring(
        {
          userId: String(profile.userId),
          points: totalPoints,
          expiresAt: new Date(first.expiresAt),
          worth: formatCurrency(totalPoints * pointValue, currency),
          key,
        },
        { settings: fullSettings },
      );
    } catch (error) {
      console.error("Failed to tell a customer their points are about to expire:", error);
    }
    toldProfiles += 1;
    toldLots += unreminded.length;
  }
  return { profiles: toldProfiles, lots: toldLots };
}
