import "server-only";
import type { AnyBulkWriteOperation } from "mongodb";
import { Types } from "mongoose";
import { CustomerProfile, LoyaltyTransaction, getSettingsLean } from "@/models";
import type { LoyaltyTier } from "@/types";
import {
  loyaltyTierRules,
  tierFieldsStage,
  tierForPoints,
  tierSwitchExpression,
  tierWindowStart,
  type LoyaltyTierRules,
} from "@/lib/loyalty/tier-rules";

/**
 * Tiers from the ledger: the points a customer earned within the tier window.
 *
 * A profile's `tierPoints` is kept in step by every ledger row that moves a
 * tier (`bucketPipeline`), so a grant or a refund updates the tier at once. What
 * no row announces is the window moving on: a row from a year ago does not
 * write anything when it turns thirteen months old. The sweep here finds the
 * profiles with rows that have just left the window and counts them again from
 * the ledger — the ledger is the truth, `tierPoints` a cache of it, as
 * `loyaltyPoints` is of the lots.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What a ledger row did to the tier, read the way `bucketDeltasOf` reads it: a
 * row written with its figures says so (`tierDelta`); an older one counted its
 * `points` when it was flagged to.
 */
const TIER_EFFECT = {
  $cond: [
    {
      $or: [
        { $ne: [{ $type: "$pendingDelta" }, "missing"] },
        { $ne: [{ $type: "$availableDelta" }, "missing"] },
        { $ne: [{ $type: "$tierDelta" }, "missing"] },
        { $ne: [{ $type: "$debtDelta" }, "missing"] },
      ],
    },
    { $ifNull: ["$tierDelta", 0] },
    { $cond: ["$countsTowardTier", "$points", 0] },
  ],
};

/** Rows that moved the tier: the figure says so, or an older row was flagged to. */
const MOVED_THE_TIER = {
  $or: [
    { tierDelta: { $exists: true, $ne: 0 } },
    { tierDelta: { $exists: false }, countsTowardTier: true },
  ],
};

/** The points each profile earned since `since`, net of what was taken back. */
export async function tierPointsSince(
  profileIds: Types.ObjectId[],
  since: Date,
): Promise<Map<string, number>> {
  if (profileIds.length === 0) return new Map();
  const rows = await LoyaltyTransaction.aggregate<{ _id: Types.ObjectId; points: number }>([
    { $match: { customerProfileId: { $in: profileIds }, createdAt: { $gte: since } } },
    { $group: { _id: "$customerProfileId", points: { $sum: TIER_EFFECT } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.points]));
}

export interface TierRecomputeReport {
  mode: "apply" | "dry-run";
  profilesChecked: number;
  /** Profiles whose points in the window differ from what they carried. */
  pointsChanged: number;
  tierMoves: { promoted: number; demoted: number };
  /** A sample of the profiles that move tier, for a person to look at. */
  samples: Array<{ profileId: string; from: LoyaltyTier; to: LoyaltyTier; points: number }>;
}

const SAMPLE_LIMIT = 20;
const emptyReport = (apply: boolean): TierRecomputeReport => ({
  mode: apply ? "apply" : "dry-run",
  profilesChecked: 0,
  pointsChanged: 0,
  tierMoves: { promoted: 0, demoted: 0 },
  samples: [],
});

const TIER_RANK: Record<LoyaltyTier, number> = { bronze: 0, silver: 1, gold: 2, platinum: 3 };

type ProfileTierRow = {
  _id: Types.ObjectId;
  tierPoints?: number;
  lifetimePoints?: number;
  loyaltyTier?: LoyaltyTier;
};

/**
 * Count the profiles' points in the window again from the ledger, and set the
 * tier they imply. Dry-run by default: nothing is written unless `apply`.
 *
 * Each profile is written only if it still carries the figure it was read with,
 * so a grant landing in between is never overwritten by a count that missed it;
 * the profile is counted again, a few times, until it settles.
 *
 * A tier that moves is told to its customer (`notifyTierChanges`), unless
 * `silent`: a recount the store asked for — a changed window, a first count at
 * a deploy — moves tiers because the rules did, not because the customer did
 * anything, and forgets any change still waiting to be told.
 */
export async function recomputeTierPoints(
  profileIds: Types.ObjectId[],
  options: {
    rules?: LoyaltyTierRules;
    now?: Date;
    apply?: boolean;
    silent?: boolean;
    report?: TierRecomputeReport;
  } = {},
): Promise<TierRecomputeReport> {
  const apply = options.apply === true;
  const report = options.report ?? emptyReport(apply);
  if (profileIds.length === 0) return report;
  const rules = options.rules ?? loyaltyTierRules((await getSettingsLean())?.orders);
  const since = tierWindowStart(options.now ?? new Date(), rules.windowMonths);

  let pending = profileIds;
  for (let pass = 0; pass < 4 && pending.length > 0; pass += 1) {
    const [profiles, sums] = await Promise.all([
      CustomerProfile.find({ _id: { $in: pending } })
        .select("tierPoints lifetimePoints loyaltyTier")
        .lean<ProfileTierRow[]>(),
      tierPointsSince(pending, since),
    ]);
    const writes: Array<AnyBulkWriteOperation<Record<string, unknown>>> = [];
    const attempted: Types.ObjectId[] = [];
    for (const profile of profiles) {
      const earned = sums.get(String(profile._id)) ?? 0;
      const carried = profile.tierPoints ?? profile.lifetimePoints ?? 0;
      const from: LoyaltyTier = profile.loyaltyTier ?? "bronze";
      const to = tierForPoints(Math.max(0, earned), rules);
      if (pass === 0) {
        report.profilesChecked += 1;
        if (earned !== carried) report.pointsChanged += 1;
        if (TIER_RANK[to] !== TIER_RANK[from]) {
          if (TIER_RANK[to] > TIER_RANK[from]) report.tierMoves.promoted += 1;
          else report.tierMoves.demoted += 1;
          if (report.samples.length < SAMPLE_LIMIT) {
            report.samples.push({ profileId: String(profile._id), from, to, points: earned });
          }
        }
      }
      if (earned === profile.tierPoints && to === from) continue;
      if (!apply) continue;
      writes.push({
        updateOne: {
          filter: {
            _id: profile._id,
            tierPoints: profile.tierPoints === undefined ? { $exists: false } : profile.tierPoints,
          },
          // A pipeline, so the tier the customer last heard of is kept by the
          // same write that changes it.
          update: options.silent
            ? [{ $set: { tierPoints: earned, loyaltyTier: to } }, { $unset: "loyaltyTierNotified" }]
            : [{ $set: { tierPoints: earned, ...tierFieldsStage({ $literal: to }) } }],
        },
      });
      attempted.push(profile._id);
    }
    if (!apply || writes.length === 0) break;
    // The collection itself: a pipeline update is not cast, and nothing here
    // wants Mongoose's validation or timestamps on a recount.
    const result = await CustomerProfile.collection.bulkWrite(writes, { ordered: false });
    // The ones whose figure changed under the count are counted again.
    if (result.matchedCount >= writes.length) break;
    const stillWrong = await CustomerProfile.find({ _id: { $in: attempted } })
      .select("tierPoints")
      .lean<Array<{ _id: Types.ObjectId; tierPoints?: number }>>();
    pending = stillWrong
      .filter((profile) => profile.tierPoints !== sums.get(String(profile._id)))
      .map((profile) => profile._id);
  }
  return report;
}

/**
 * Count every profile that has earned or holds a tier again, in pages. For a
 * deploy that introduces the window, or after the store changes how long it is.
 */
export async function recomputeAllTierPoints(
  options: {
    rules?: LoyaltyTierRules;
    now?: Date;
    apply?: boolean;
    /** Move tiers without telling anyone; see `recomputeTierPoints`. */
    silent?: boolean;
    chunkSize?: number;
  } = {},
): Promise<TierRecomputeReport> {
  const apply = options.apply === true;
  const report = emptyReport(apply);
  const chunkSize = Math.max(1, options.chunkSize ?? 500);
  const rules = options.rules ?? loyaltyTierRules((await getSettingsLean())?.orders);
  let after: Types.ObjectId | null = null;
  for (;;) {
    const page: Array<{ _id: Types.ObjectId }> = await CustomerProfile.find({
      ...(after ? { _id: { $gt: after } } : {}),
      $or: [
        { lifetimePoints: { $gt: 0 } },
        { tierPoints: { $exists: true, $ne: 0 } },
        { loyaltyTier: { $ne: "bronze" } },
      ],
    })
      .sort({ _id: 1 })
      .limit(chunkSize)
      .select("_id")
      .lean();
    if (page.length === 0) break;
    after = page[page.length - 1]._id;
    await recomputeTierPoints(
      page.map((profile) => profile._id),
      { rules, now: options.now, apply, silent: options.silent, report },
    );
  }
  return report;
}

/**
 * The profiles with ledger rows that have just left the window, counted again.
 * Looks back a few days rather than to the last run, so a missed run or two
 * heals itself; counting a profile again is harmless. `limit` is the page
 * size: every page is visited, so customers beyond the first page cannot
 * age out of the lookback without being counted.
 */
export async function sweepTierWindow(
  options: { now?: Date; lookbackDays?: number; limit?: number } = {},
): Promise<{ profiles: number; promoted: number; demoted: number }> {
  const now = options.now ?? new Date();
  const rules = loyaltyTierRules((await getSettingsLean())?.orders);
  const to = tierWindowStart(now, rules.windowMonths);
  const from = new Date(to.getTime() - Math.max(1, options.lookbackDays ?? 3) * DAY_MS);
  const limit = Math.max(1, options.limit ?? 2000);
  const report = emptyReport(true);
  let after: Types.ObjectId | null = null;
  for (;;) {
    const rows: Array<{ _id: Types.ObjectId }> = await LoyaltyTransaction.aggregate([
      { $match: {
        createdAt: { $gt: from, $lte: to },
        ...MOVED_THE_TIER,
        ...(after ? { customerProfileId: { $gt: after } } : {}),
      } },
      { $group: { _id: "$customerProfileId" } },
      { $sort: { _id: 1 } },
      { $limit: limit },
    ]);
    if (rows.length === 0) break;
    await recomputeTierPoints(
      rows.map((row) => row._id),
      { rules, now, apply: true, report },
    );
    after = rows[rows.length - 1]._id;
    if (rows.length < limit) break;
  }
  return {
    profiles: report.profilesChecked,
    promoted: report.tierMoves.promoted,
    demoted: report.tierMoves.demoted,
  };
}

/**
 * Set every profile's tier by the rules, from the points it already carries —
 * for when the store moves a threshold. One write; the window is untouched.
 * `silent` moves the tiers without telling anyone, as `recomputeTierPoints` does.
 */
export async function retierAllProfiles(
  rules: LoyaltyTierRules,
  options: { silent?: boolean } = {},
): Promise<number> {
  const points = { $ifNull: ["$tierPoints", { $ifNull: ["$lifetimePoints", 0] }] };
  const tier = tierSwitchExpression(rules, points);
  const result = await CustomerProfile.updateMany(
    { $expr: { $ne: [{ $ifNull: ["$loyaltyTier", "bronze"] }, tier] } },
    options.silent
      ? [{ $set: { loyaltyTier: tier } }, { $unset: "loyaltyTierNotified" }]
      : [{ $set: tierFieldsStage(tier) }],
    { updatePipeline: true },
  );
  return result.modifiedCount;
}

/**
 * What the store's saved tier rules changed: a different window counts every
 * profile again; different thresholds only move tiers. Run after the settings
 * are saved; the hourly sweep and the next movement of each profile mend what
 * this misses.
 *
 * Silent: the tiers moved because the store changed its rules, not because a
 * customer did anything, and a store that did that should be the one to say so.
 */
export async function applyTierRuleChange(params: {
  before: LoyaltyTierRules;
  after: LoyaltyTierRules;
}): Promise<void> {
  const { before, after } = params;
  if (before.windowMonths !== after.windowMonths) {
    await recomputeAllTierPoints({ rules: after, apply: true, silent: true });
    return;
  }
  const t = (rules: LoyaltyTierRules) =>
    `${rules.thresholds.silver}/${rules.thresholds.gold}/${rules.thresholds.platinum}`;
  if (t(before) !== t(after)) await retierAllProfiles(after, { silent: true });
}
