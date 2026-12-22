import mongoose from "mongoose";

/**
 * Affiliate vendor-share index migration (Phase 3 — P3-2)
 * =========================================================
 *
 * Creates the one index `vendorAffiliateFeeOwed` relies on: a vendor's own
 * approved, vendor-funded commission rows not yet claimed by a payout or a
 * commission invoice, split by which collection path they belong to
 * (`platformSettled`), oldest first.
 *
 *   affiliatecommissions { vendorId, book, status, platformSettled, vendorFeePayoutId, vendorFeeInvoiceId, createdAt }
 *     `vendorAffiliateFeeOwed`'s own candidate page — see
 *     lib/affiliate/vendor-fee-owed.ts.
 *
 * Purely additive — every row written before P3-2 shipped has
 * `vendorAmount: 0` and never matches this query's own `vendorAmount: {$gt:
 * 0}` filter, so nothing here changes what any existing payout or invoice
 * already read.
 *
 * Usage:
 *   node --env-file=.env scripts/migrate-affiliate-vendor-share-indexes.mjs            (apply)
 *   node --env-file=.env scripts/migrate-affiliate-vendor-share-indexes.mjs --dry-run  (report only)
 */

const DRY_RUN = process.argv.includes("--dry-run");

const ENSURE_AFFILIATE_COMMISSIONS = [
  {
    name: "vendorId_1_book_1_status_1_platformSettled_1_vendorFeePayoutId_1_vendorFeeInvoiceId_1_createdAt_1",
    key: {
      vendorId: 1,
      book: 1,
      status: 1,
      platformSettled: 1,
      vendorFeePayoutId: 1,
      vendorFeeInvoiceId: 1,
      createdAt: 1,
    },
  },
];

const CREATE_IF_MISSING = new Set(["affiliatecommissions"]);

async function migrateCollection(db, collectionName, wanted) {
  let collection = db.collection(collectionName);
  let existing = await collection.indexes().catch(() => null);

  if (existing === null) {
    if (!CREATE_IF_MISSING.has(collectionName)) {
      console.log(`  • ${collectionName}: collection not found, skipping`);
      return 0;
    }
    if (DRY_RUN) {
      console.log(`  [dry-run] would create collection ${collectionName}`);
      existing = [];
    } else {
      await db.createCollection(collectionName);
      console.log(`  + created collection ${collectionName}`);
      collection = db.collection(collectionName);
      existing = await collection.indexes();
    }
  }

  const byName = new Set(existing.map((index) => index.name));
  let created = 0;
  for (const { name, key, options = {} } of wanted) {
    if (byName.has(name)) {
      console.log(`  = ${collectionName}.${name} already present`);
      continue;
    }
    if (DRY_RUN) {
      console.log(`  + would create ${collectionName}.${name} ${JSON.stringify(key)}`);
    } else {
      await collection.createIndex(key, { name, background: true, ...options });
      console.log(`  + created ${collectionName}.${name} ${JSON.stringify(key)}`);
    }
    created += 1;
  }
  return created;
}

async function run() {
  const MONGODB_URI = process.env.MONGODB_URI;
  const MONGODB_DB_NAME = process.env.MONGODB_DB_NAME;
  if (!MONGODB_URI) {
    console.error("❌ Missing MONGODB_URI in environment.");
    process.exit(1);
  }

  await mongoose.connect(MONGODB_URI, {
    ...(MONGODB_DB_NAME ? { dbName: MONGODB_DB_NAME } : {}),
  });
  const db = mongoose.connection.db;
  console.log(
    `${DRY_RUN ? "🔍 Dry run" : "🚀 Applying"} on database "${db.databaseName}"`,
  );

  const created = await migrateCollection(
    db,
    "affiliatecommissions",
    ENSURE_AFFILIATE_COMMISSIONS,
  );

  console.log(
    DRY_RUN
      ? `✅ Dry run complete — ${created} index(es) would be created.`
      : `✅ Done — ${created} index(es) created.`,
  );
  await mongoose.disconnect();
}

run().catch(async (error) => {
  console.error("❌ Migration failed:", error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
