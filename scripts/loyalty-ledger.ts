import { pathToFileURL } from "node:url";
import { connectDB, mongoose } from "@/lib/db";
import {
  LOYALTY_LEDGER_SETTLE_MS,
  loyaltyLiabilityFrom,
  trueUpLoyaltyLiability,
  type LoyaltyLiabilityRun,
} from "@/lib/finance/loyalty-liability";

/**
 * Loyalty points on the books: start carrying what shoppers hold as a liability,
 * and check the books against the balances.
 *
 * Until this has run, the books cost points when they are spent: a sale paid in
 * points books that part against promotions, and points shoppers hold are nowhere
 * in the figures. Running it with `--apply` once starts the other way (the same
 * as store credit): it records today as the day the books began carrying points,
 * then books what shoppers hold at what a point is worth now, as
 * `loyalty_points_payable` against `opening_loyalty_equity` — not against this
 * period's promotions, because that cost was paid when the points were earned.
 * From then on every movement of points posts itself.
 *
 * It is safe to run again: it books only the difference between what shoppers
 * hold and what the ledger says, so a second run on a quiet store writes nothing,
 * and one after a movement that raced the first corrects it. Run it when the store
 * is quiet; the first run waits a minute before it counts (the start day is set
 * that far ahead, so every running server knows about it), and then books
 * everything. Run it again now and then, too: each movement of points is booked at
 * what a point is worth and rounded to the currency's smallest unit on its own,
 * which over many movements drifts a little from what shoppers hold in all.
 * The dry run writes nothing and says what it would.
 *
 * Usage:
 *   pnpm loyalty:ledger            # report what it would do
 *   pnpm loyalty:ledger --apply    # do it
 */
export async function main(args = process.argv.slice(2)): Promise<LoyaltyLiabilityRun> {
  const apply = args.includes("--apply");
  await connectDB();
  console.log(`${apply ? "Applying to" : "Dry run on"} database "${mongoose.connection.name}"`);
  if (apply && !(await loyaltyLiabilityFrom())) {
    console.log(
      `Starting the books ${LOYALTY_LEDGER_SETTLE_MS / 1000} seconds from now, and counting once that has passed, so every running server notices first.`,
    );
  }
  const run = await trueUpLoyaltyLiability({ mode: "opening", apply, settleMs: LOYALTY_LEDGER_SETTLE_MS });
  const { measure } = run;
  console.log(
    run.liabilityFrom
      ? `The books have carried loyalty points since ${run.liabilityFrom.toISOString()}.`
      : "The books do not carry loyalty points yet.",
  );
  console.log(
    `Shoppers hold ${measure.points} points (${measure.available} spendable, ${measure.held} held for unpaid orders), ` +
      `worth ${measure.amount} ${measure.currency} at ${measure.pointValue} a point.`,
  );
  console.log(`The ledger says ${run.ledger} ${measure.currency} is owed in points.`);
  if (run.delta === 0) {
    console.log("Nothing to book: the ledger already says what shoppers hold.");
  } else if (apply) {
    console.log(`Booked ${run.delta} ${measure.currency} (${run.written} ledger ${run.written === 1 ? "entry" : "entries"}).`);
  } else {
    console.log(`Would book ${run.delta} ${measure.currency}. Nothing was written. Run again with --apply.`);
  }
  return run;
}

function isEntrypoint() {
  const invokedPath = process.argv[1];
  return Boolean(invokedPath) && pathToFileURL(invokedPath).href === import.meta.url;
}

if (isEntrypoint()) {
  main()
    .catch((error) => {
      console.error("Loyalty ledger failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await mongoose.disconnect();
    });
}
