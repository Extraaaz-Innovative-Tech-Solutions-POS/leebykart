import mongoose from "mongoose";

/**
 * Refer & Earn index migration (Phase 2 · P2-1)
 * ==============================================
 *
 * Creates the indexes the `Referral` model relies on. Purely additive — a new
 * collection, created on its first write if nothing has run this yet.
 *
 *   referrals { refereeUserId } unique, partial (only where set)
 *     "A person is referred once" — most rows have no `refereeUserId` at all
 *     until a guest's Referral (tracked by email) is claimed by an account.
 *   referrals { referrerUserId, status }
 *     A referrer's own friends list (`/account/refer`) and the admin
 *     Referrals queue's per-status counts.
 *   referrals { refereeEmailNorm }
 *     How `claimGuestCustomerData` finds a guest order's row to bind once
 *     that email creates an account.
 *   trackingcodes { ownerUserId } unique, partial program=referral
 *     One referral share code per owner; affiliate links keep their own rules.
 *   referralrewardjobs { dueAt }
 *     Durable payment/refund reconciliation, independent of loyalty.
 *   referralrewardguards / referralorderguards
 *     Created before financial transactions first need their primary indexes.
 *
 * Usage:
 *   node --env-file=.env scripts/migrate-referral-indexes.mjs            (apply)
 *   node --env-file=.env scripts/migrate-referral-indexes.mjs --dry-run  (report only)
 */

const DRY_RUN = process.argv.includes("--dry-run");

const ENSURE_REFERRALS = [
  {
    name: "refereeUserId_1",
    key: { refereeUserId: 1 },
    options: {
      unique: true,
      partialFilterExpression: { refereeUserId: { $exists: true } },
    },
  },
  {
    name: "referrerUserId_1_status_1",
    key: { referrerUserId: 1, status: 1 },
  },
  {
    name: "refereeEmailNorm_1",
    key: { refereeEmailNorm: 1 },
  },
  {
    name: "status_1_fraud.decision_1_lastRewardCheckAt_1__id_1",
    key: { status: 1, "fraud.decision": 1, lastRewardCheckAt: 1, _id: 1 },
  },
  {
    name: "status_1_couponId_1",
    key: { status: 1, couponId: 1 },
  },
];

const ENSURE_TRACKING_CODES = [{
  name: "referral_owner_unique", key: { ownerUserId: 1 },
  options: { unique: true, partialFilterExpression: { program: "referral" } },
}];
const ENSURE_RETRY_JOBS = [{ name: "dueAt_1", key: { dueAt: 1 } }];

// Existing share links are never silently deleted. Resolve legacy duplicate
// owners explicitly before installing the new invariant.
async function assertUniqueReferralOwners(db) {
  const duplicate = await db.collection("trackingcodes").aggregate([
    { $match: { program: "referral" } },
    { $group: { _id: "$ownerUserId", count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } }, { $limit: 1 },
  ]).next();
  if (duplicate) throw new Error("Duplicate referral code owners exist. Resolve them before migration; existing share links were left intact.");
}

async function migrateCollection(db, collectionName, wanted) {
  let collection = db.collection(collectionName);
  let existing = await collection.indexes().catch(() => null);

  if (existing === null) {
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

  await assertUniqueReferralOwners(db);
  let created = 0;
  for (const [name, indexes] of [
    ["referrals", ENSURE_REFERRALS],
    ["trackingcodes", ENSURE_TRACKING_CODES],
    ["referralrewardguards", []],
    ["referralorderguards", []],
    ["referralrewardjobs", ENSURE_RETRY_JOBS],
  ]) created += await migrateCollection(db, name, indexes);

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
