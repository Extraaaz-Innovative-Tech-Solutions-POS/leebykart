import "server-only";
import { Types } from "mongoose";
import { CustomerProfile } from "@/models";
import { LoyaltyLot } from "@/models/loyalty-lot.model";
import { openLotUnderBalance } from "@/lib/loyalty/balance";

/**
 * Checking a profile's cached balance against its lots, and putting lots under
 * the balances customers held before there were any.
 *
 * `loyaltyPoints` is a cache of what a profile's lots hold; the lots are the
 * truth (models/loyalty-lot.model.ts). Two things make them differ. A balance
 * older than the lots has no lots behind it — it needs an opening lot for what
 * it holds. And a write that stopped halfway can leave the cache behind the
 * lots, which is corrected to what they hold. Nothing here changes a balance:
 * the points a customer can see stay the points they can see.
 *
 * Every lot that still holds points counts, expired or not: a lot past its end
 * date stays in the cache until the expiry sweep (lib/loyalty/expiry.ts) takes
 * it off, and checked against the live lots alone it would look like a missing
 * lot and be given an opening lot — the points it lost would come back.
 */

export interface LotReconcileOptions {
  /** Write the fixes. Absent, the run only reports what it would do. */
  apply?: boolean;
  /** Profiles per round trip. */
  chunkSize?: number;
}

export interface LotReconcileReport {
  mode: "apply" | "dry-run";
  profilesChecked: number;
  /** Balances with no lots behind them, and the points an opening lot gives each. */
  opening: { profiles: number; points: number };
  /** Caches below what the lots hold, set to what the lots hold. */
  cacheBehind: { profiles: number; points: number };
  /** A sample of the profiles touched, for a person to look at. */
  samples: Array<{ profileId: string; cache: number; lots: number; fix: "opening-lot" | "cache" }>;
}

const SAMPLE_LIMIT = 20;

async function heldLotsByProfile(profileIds: Types.ObjectId[]) {
  const rows = await LoyaltyLot.aggregate<{ _id: Types.ObjectId; points: number; lots: number }>([
    { $match: { profileId: { $in: profileIds }, remaining: { $gt: 0 } } },
    { $group: { _id: "$profileId", points: { $sum: "$remaining" }, lots: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row]));
}

export async function reconcileLots(options: LotReconcileOptions = {}): Promise<LotReconcileReport> {
  const apply = options.apply === true;
  const chunkSize = Math.max(1, options.chunkSize ?? 500);
  const report: LotReconcileReport = {
    mode: apply ? "apply" : "dry-run",
    profilesChecked: 0,
    opening: { profiles: 0, points: 0 },
    cacheBehind: { profiles: 0, points: 0 },
    samples: [],
  };
  const note = (profileId: unknown, cache: number, lots: number, fix: "opening-lot" | "cache") => {
    if (report.samples.length < SAMPLE_LIMIT) {
      report.samples.push({ profileId: String(profileId), cache, lots, fix });
    }
  };

  // Profiles holding points, keyset-paged so a large store never loads at once.
  let after: Types.ObjectId | null = null;
  const seen = new Set<string>();
  for (;;) {
    const profiles: Array<{ _id: Types.ObjectId; loyaltyPoints?: number }> =
      await CustomerProfile.find({
        loyaltyPoints: { $gt: 0 },
        ...(after ? { _id: { $gt: after } } : {}),
      })
        .sort({ _id: 1 })
        .limit(chunkSize)
        .select("_id loyaltyPoints")
        .lean();
    if (profiles.length === 0) break;
    after = profiles[profiles.length - 1]._id;
    const lots = await heldLotsByProfile(profiles.map((profile) => profile._id));

    for (const profile of profiles) {
      seen.add(String(profile._id));
      report.profilesChecked += 1;
      const cache = Math.max(0, Math.floor(profile.loyaltyPoints ?? 0));
      const held = lots.get(String(profile._id));
      const lotPoints = held?.points ?? 0;
      if (cache > lotPoints) {
        const gap = cache - lotPoints;
        report.opening.profiles += 1;
        report.opening.points += gap;
        note(profile._id, cache, lotPoints, "opening-lot");
        if (apply) await openLotUnderBalance(profile._id, gap, held?.lots ?? 0, null);
      } else if (cache < lotPoints) {
        report.cacheBehind.profiles += 1;
        report.cacheBehind.points += lotPoints - cache;
        note(profile._id, cache, lotPoints, "cache");
        if (apply) {
          await CustomerProfile.updateOne({ _id: profile._id }, { $set: { loyaltyPoints: lotPoints } });
        }
      }
    }
  }

  // Lots behind a cache of nothing: the profile reads zero while its lots hold points.
  let lotAfter: Types.ObjectId | null = null;
  for (;;) {
    const grouped: Array<{ _id: Types.ObjectId; points: number }> = await LoyaltyLot.aggregate([
      { $match: { remaining: { $gt: 0 }, ...(lotAfter ? { profileId: { $gt: lotAfter } } : {}) } },
      { $group: { _id: "$profileId", points: { $sum: "$remaining" } } },
      { $sort: { _id: 1 } },
      { $limit: chunkSize },
    ]);
    if (grouped.length === 0) break;
    lotAfter = grouped[grouped.length - 1]._id;
    for (const row of grouped) {
      if (seen.has(String(row._id))) continue;
      const profile = await CustomerProfile.findById(row._id).select("loyaltyPoints").lean<{ loyaltyPoints?: number } | null>();
      if (!profile) continue;
      report.profilesChecked += 1;
      if ((profile.loyaltyPoints ?? 0) !== row.points) {
        report.cacheBehind.profiles += 1;
        report.cacheBehind.points += row.points - (profile.loyaltyPoints ?? 0);
        note(row._id, profile.loyaltyPoints ?? 0, row.points, "cache");
        if (apply) {
          await CustomerProfile.updateOne({ _id: row._id }, { $set: { loyaltyPoints: row.points } });
        }
      }
    }
  }
  return report;
}
