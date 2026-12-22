import mongoose from "mongoose";

/**
 * Affiliate payout index migration (Phase 1 — P1-4)
 * ===================================================
 *
 * Creates the indexes affiliate payouts rely on. Purely additive — the
 * `affiliatepayouts` collection is new, and `affiliates` only gains one
 * sparse index nothing else uses yet.
 *
 *   affiliatepayouts { key } unique
 *     One draft per affiliate, month and currency — the duplicate-draft guard.
 *   affiliatepayouts { affiliateId, status, createdAt }
 *     The affiliate's own payout history, and the admin Payouts tab filtered
 *     to one affiliate.
 *   affiliatepayouts { status, createdAt }
 *     The admin Payouts tab's drafts/processing/paid lists, and the daily
 *     ledger-reconcile sweep (lib/finance/ledger-reconcile.ts).
 *
 *   affiliates { payout.pending.tokenHash } sparse
 *     The confirmation-link lookup (lib/affiliate/payout-details.ts) — sparse
 *     because most affiliates have no change pending at any given time.
 *
 * Stores that leave Mongoose `autoIndex` on get all of them on the next boot;
 * this script exists for deployments that run with MONGODB_AUTO_INDEX=false,
 * and for the worktree-local test databases this phase's own DB suite runs
 * against.
 *
 * Usage:
 *   node --env-file=.env scripts/migrate-affiliate-payout-indexes.mjs            (apply)
 *   node --env-file=.env scripts/migrate-affiliate-payout-indexes.mjs --dry-run  (report only)
 */

const DRY_RUN = process.argv.includes("--dry-run");

const ENSURE_AFFILIATE_PAYOUTS = [
  { name: "key_1", key: { key: 1 }, options: { unique: true } },
  { name: "affiliateId_1_status_1_createdAt_-1", key: { affiliateId: 1, status: 1, createdAt: -1 } },
  { name: "status_1_createdAt_-1", key: { status: 1, createdAt: -1 } },
];

const ENSURE_AFFILIATES = [
  {
    name: "payout.pending.tokenHash_1",
    key: { "payout.pending.tokenHash": 1 },
    options: { sparse: true },
  },
];

const CREATE_IF_MISSING = new Set(["affiliatepayouts"]);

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

  let created = 0;
  for (const [collectionName, wanted] of [
    ["affiliatepayouts", ENSURE_AFFILIATE_PAYOUTS],
    ["affiliates", ENSURE_AFFILIATES],
  ]) {
    created += await migrateCollection(db, collectionName, wanted);
  }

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
