import { pathToFileURL } from "node:url";
import { connectDB, mongoose } from "@/lib/db";
import { recomputeAllTierPoints } from "@/lib/loyalty/tiers";

/**
 * Loyalty tiers: count every customer's points within the tier window again
 * from the ledger, and set the tier they imply.
 *
 * A customer's tier comes from the points they earned in the last N months
 * (Settings → Order Settings → Loyalty); `tierPoints` on the profile is a cache
 * of that count, kept in step by every movement and by the hourly sweep
 * (`/api/cron/loyalty`). Run this once when the window is introduced — a profile
 * written before it reads as its lifetime points until it is counted — and
 * after the store changes the window's length. The dry run says how many
 * customers would move up or down a tier, so a store can look before it writes.
 * It changes no balance: only `tierPoints` and `loyaltyTier`.
 *
 * Tiers it moves are not announced: they move because the rules did, not
 * because a customer did anything. `--notify` tells those customers too, at the
 * next hourly loyalty run.
 *
 * Usage:
 *   pnpm loyalty:tiers                    # report what it would do
 *   pnpm loyalty:tiers --apply            # do it, quietly
 *   pnpm loyalty:tiers --apply --notify   # do it, and tell whose level moved
 */
export async function main(args = process.argv.slice(2)) {
  const apply = args.includes("--apply");
  const silent = !args.includes("--notify");
  await connectDB();
  console.log(`${apply ? "Applying to" : "Dry run on"} database "${mongoose.connection.name}"`);
  const report = await recomputeAllTierPoints({ apply, silent });
  console.log(
    `Loyalty tiers ${report.mode}: ${report.profilesChecked} profiles checked, ` +
      `${report.pointsChanged} with different points in the window, ` +
      `${report.tierMoves.promoted} moving up a tier, ${report.tierMoves.demoted} moving down.`,
  );
  for (const sample of report.samples) {
    console.log(`  ${sample.profileId}: ${sample.from} → ${sample.to} (${sample.points} points in the window)`);
  }
  if (!apply && report.pointsChanged + report.tierMoves.promoted + report.tierMoves.demoted > 0) {
    console.log("Nothing was written. Run again with --apply to write the counts.");
  }
  return report;
}

function isEntrypoint() {
  const invokedPath = process.argv[1];
  return Boolean(invokedPath) && pathToFileURL(invokedPath).href === import.meta.url;
}

if (isEntrypoint()) {
  main()
    .catch((error) => {
      console.error("Loyalty tiers failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await mongoose.disconnect();
    });
}
