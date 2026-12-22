import mongoose from "mongoose";

/**
 * Loyalty sync index migration (P0-5)
 * ====================================
 *
 * Creates the indexes P0-5's pending/release model relies on.
 *
 *   loyaltytransactions { idempotencyKey } unique
 *     The claim-once guarantee every award/release/reverse write makes.
 *   loyaltytransactions { customerProfileId, createdAt }
 *     A customer's own loyalty history, newest first — the admin customer
 *     screen and the account overview.
 *   loyaltytransactions { orderId, kind }
 *     An order's own loyalty rows (pending, release, reverse), for support
 *     and for the backfill's own checks.
 *   loyaltytransactions { createdAt }
 *     The tier sweep: rows that have just left the tier window, across
 *     customers (lib/loyalty/tiers.ts).
 *
 *   loyaltylots { idempotencyKey } unique, { profileId, remaining, expiresAt,
 *   createdAt }, { orderId }, { expiresAt, remaining }
 *     The lots a customer's spendable points are made of: one per grant, once;
 *     the lots a spend takes from, soonest to expire first; an order's own lot;
 *     the expiry sweep, if a programme sets an expiry.
 *
 *   customerprofiles { loyaltyTierNotified } partial
 *     The tier notifier's queue: the few profiles whose change of tier is
 *     waiting to be told to the customer (lib/loyalty/tier-notify.ts). Partial on
 *     the field existing, so it holds only those.
 *
 *   orders { loyalty.releasedAt, loyalty.pendingUntil } partial
 *     What `releaseDueRewards` pages through: orders with pending points
 *     (`loyalty.pointsAwarded` exists) not yet released. Partial on that
 *     existence so the index stays small — most orders carry no loyalty
 *     subdocument at all, and an already-released one is excluded by the
 *     `releasedAt` key itself once this index covers it.
 *   orders { loyalty.releasedAt, loyalty.nextCheckAt } partial
 *     The release job's queue: orders with points still pending, in the order
 *     their next turn comes. `releasedAt` leads so the job reads only the
 *     unreleased ones, and `nextCheckAt` follows so they come back already in
 *     queue order. Orders awarded before the queue existed have no
 *     `nextCheckAt`; they sort first and are given one the first time they
 *     are looked at, so nothing has to be back-filled.
 *   orders { loyalty.awardRetryAt } partial
 *     Orders paid whose points have not been awarded yet, noted at payment and
 *     cleared by the award: what `retryMissedAwards` looks for. Partial on the
 *     note, which only a few orders ever carry at once.
 *   orders { loyalty.noticePoints } partial
 *     Orders whose points were released and whose customer has not been told:
 *     what `notifyReleasedPoints` (lib/loyalty/release-notify.ts) looks for.
 *     Partial on the note, which an order carries only between its release and
 *     the next hourly loyalty run.
 *
 * Usage:
 *   node --env-file=.env scripts/migrate-loyalty-sync-indexes.mjs            (apply)
 *   node --env-file=.env scripts/migrate-loyalty-sync-indexes.mjs --dry-run  (report only)
 */

const DRY_RUN = process.argv.includes("--dry-run");

const ENSURE_LOYALTY_TRANSACTIONS = [
  { name: "idempotencyKey_1", key: { idempotencyKey: 1 }, options: { unique: true } },
  {
    name: "customerProfileId_1_createdAt_-1",
    key: { customerProfileId: 1, createdAt: -1 },
  },
  { name: "orderId_1_kind_1", key: { orderId: 1, kind: 1 } },
  { name: "createdAt_1", key: { createdAt: 1 } },
];

const ENSURE_LOYALTY_LOTS = [
  { name: "idempotencyKey_1", key: { idempotencyKey: 1 }, options: { unique: true } },
  {
    name: "profileId_1_remaining_1_expiresAt_1_createdAt_1",
    key: { profileId: 1, remaining: 1, expiresAt: 1, createdAt: 1 },
  },
  { name: "orderId_1", key: { orderId: 1 }, options: { sparse: true } },
  { name: "expiresAt_1_remaining_1", key: { expiresAt: 1, remaining: 1 }, options: { sparse: true } },
];

const ENSURE_CUSTOMER_PROFILES = [
  {
    name: "loyaltyTierNotified_1",
    key: { loyaltyTierNotified: 1 },
    options: { partialFilterExpression: { loyaltyTierNotified: { $exists: true } } },
  },
];

const ENSURE_ORDERS = [
  {
    name: "loyalty.releasedAt_1_loyalty.pendingUntil_1",
    key: { "loyalty.releasedAt": 1, "loyalty.pendingUntil": 1 },
    options: {
      partialFilterExpression: { "loyalty.pointsAwarded": { $exists: true } },
    },
  },
  {
    name: "loyalty.releasedAt_1_loyalty.nextCheckAt_1",
    key: { "loyalty.releasedAt": 1, "loyalty.nextCheckAt": 1 },
    options: {
      partialFilterExpression: { "loyalty.pointsAwarded": { $exists: true } },
    },
  },
  {
    name: "loyalty.awardRetryAt_1",
    key: { "loyalty.awardRetryAt": 1 },
    options: {
      partialFilterExpression: { "loyalty.awardRetryAt": { $exists: true } },
    },
  },
  {
    name: "loyalty.noticePoints_1",
    key: { "loyalty.noticePoints": 1 },
    options: {
      partialFilterExpression: { "loyalty.noticePoints": { $exists: true } },
    },
  },
];

/** `loyaltytransactions` is new; a fresh install only creates it on its first insert. */
const CREATE_IF_MISSING = new Set(["loyaltytransactions", "loyaltylots"]);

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
    ["loyaltytransactions", ENSURE_LOYALTY_TRANSACTIONS],
    ["loyaltylots", ENSURE_LOYALTY_LOTS],
    ["customerprofiles", ENSURE_CUSTOMER_PROFILES],
    ["orders", ENSURE_ORDERS],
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
