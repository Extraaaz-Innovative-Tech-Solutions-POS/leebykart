import { pathToFileURL } from "node:url";
import { connectDB, mongoose } from "@/lib/db";
import { reconcileLots } from "@/lib/loyalty/reconcile";

/**
 * Loyalty lots: put lots under existing balances, and check the balances.
 *
 * A customer's spendable points are the lots they hold (models/loyalty-lot.model.ts);
 * `loyaltyPoints` on the profile is a cache of them. A balance that was earned
 * before lots existed has none behind it, and nothing can be spent from it until
 * it does. Run this once before redemption is switched on, and any time after to
 * check that the cache and the lots agree. It never changes what a customer's
 * balance reads: an opening lot gives the balance something to be spent from, and
 * a cache found behind its lots is set to what they hold.
 *
 * Usage:
 *   pnpm loyalty:lots            # report what it would do
 *   pnpm loyalty:lots --apply    # do it
 */
export async function main(args = process.argv.slice(2)) {
  const apply = args.includes("--apply");
  await connectDB();
  const database = mongoose.connection.name;
  console.log(`${apply ? "Applying to" : "Dry run on"} database "${database}"`);
  const report = await reconcileLots({ apply });
  console.log(
    `Loyalty lots ${report.mode}: ${report.profilesChecked} profiles checked, ` +
      `${report.opening.profiles} need an opening lot (${report.opening.points} points), ` +
      `${report.cacheBehind.profiles} caches behind their lots (${report.cacheBehind.points} points).`,
  );
  for (const sample of report.samples) {
    console.log(`  ${sample.profileId}: cache ${sample.cache}, lots ${sample.lots} → ${sample.fix}`);
  }
  if (!apply && report.opening.profiles + report.cacheBehind.profiles > 0) {
    console.log("Nothing was written. Run again with --apply to write the fixes.");
  }
  if (apply && report.cacheBehind.profiles > 0) {
    // A balance corrected up to what its lots hold moved without a loyalty
    // ledger row. If the books already post that row, they agree and nothing is
    // booked; if not, the difference is booked now (against equity).
    const { settleLoyaltyLiabilityAfterRestatement } = await import("@/lib/finance/loyalty-liability");
    const settled = await settleLoyaltyLiabilityAfterRestatement();
    if (settled?.written) {
      console.log(
        `Booked ${settled.delta} ${settled.measure.currency} against opening equity: the books now carry the points shoppers hold.`,
      );
    }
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
      console.error("Loyalty lots failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await mongoose.disconnect();
    });
}
