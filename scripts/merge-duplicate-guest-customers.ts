import { pathToFileURL } from "node:url";
import { mongoose } from "@/lib/db";
import { mergeGuestRowsIntoAccounts } from "@/lib/customers/customer";

/**
 * `pnpm db:migrate duplicate-guest-customers` — one customer row per shopper.
 *
 * The storefront's newsletter box and Campaign Banner forms used to file a
 * signed-out visitor's address as a guest row without checking whether a
 * shopper's account already had it, which listed that shopper twice. This
 * folds each such guest row into the account's own (see
 * `mergeGuestRowsIntoAccounts` for what moves and what is left). Writes unless
 * `--dry-run`; safe to re-run.
 */
export async function main(args = process.argv.slice(2)) {
  const apply = !args.includes("--dry-run");
  const report = await mergeGuestRowsIntoAccounts({ apply });
  console.log(
    `Duplicate guest customers ${apply ? "merged" : "(dry run)"}: ${report.found} guest rows share an account's email, ${report.merged} ${apply ? "folded into" : "would fold into"} their account, ${report.skipped.length} left.`,
  );
  for (const row of report.skipped) {
    console.log(`  left ${row.email}: ${row.reason}`);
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
      console.error("Duplicate guest customer merge failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await mongoose.disconnect();
    });
}
