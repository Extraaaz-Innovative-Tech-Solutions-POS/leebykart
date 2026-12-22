import mongoose from "mongoose";

/**
 * Affiliate commission index migration (Phase 1 — P1-2; extended by P4-2)
 * =========================================================================
 *
 * Creates the indexes the commission engine's own queries need.
 *
 *   affiliatecommissions { key } unique
 *     `createAffiliateCommissions`'s idempotency claim — one row per
 *     orderId:subOrderId, however many times `onOrderPaid` fires.
 *   affiliatecommissions { affiliateId, status, createdAt }
 *     An affiliate's own commission list and dashboard numbers, newest first.
 *   affiliatecommissions { status, holdUntil }
 *     `approveDueCommissions`'s own candidate page: pending rows whose
 *     estimated hold has passed or was never estimated.
 *   affiliatecommissions { status, digestedAt }
 *     The weekly commission digest's (P4-2) own candidate page: approved or
 *     paid rows never yet summarized to their affiliate.
 *
 * Purely additive — a new collection nothing writes to until Phase 1's
 * commission engine is reached by a paid, affiliate-attributed order.
 *
 * Usage:
 *   node --env-file=.env scripts/migrate-affiliate-commission-indexes.mjs            (apply)
 *   node --env-file=.env scripts/migrate-affiliate-commission-indexes.mjs --dry-run  (report only)
 */

const DRY_RUN = process.argv.includes("--dry-run");

const ENSURE_AFFILIATE_COMMISSIONS = [
  { name: "key_1", key: { key: 1 }, options: { unique: true } },
  {
    name: "affiliateId_1_status_1_createdAt_-1",
    key: { affiliateId: 1, status: 1, createdAt: -1 },
  },
  { name: "status_1_holdUntil_1", key: { status: 1, holdUntil: 1 } },
  { name: "status_1_nextCheckAt_1__id_1", key: { status: 1, nextCheckAt: 1, _id: 1 } },
  { name: "status_1_digestedAt_1", key: { status: 1, digestedAt: 1 } },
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
