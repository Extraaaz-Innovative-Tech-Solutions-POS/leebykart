import mongoose from "mongoose";

/**
 * Affiliate program index migration (Phase 0)
 * ============================================
 *
 * Creates the indexes the affiliate program's foundation models declare.
 * Purely additive — every collection here is new, or (`orders`) only gains
 * two sparse indexes nothing else uses yet, since nothing posts a commission
 * or writes `Order.attribution` until later phases.
 *
 *   affiliates { userId } unique
 *     One Affiliate row per user — the program has no sub-affiliates (D10).
 *   affiliates { status, createdAt }
 *     The approval queue and the affiliate's own dashboard, newest first.
 *
 *   trackingcodes { code } unique
 *     The `/r/CODE` namespace — shared with Coupon by application-level
 *     checks (lib/affiliate/codes.ts), not by a cross-collection index.
 *   trackingcodes { ownerUserId, program }
 *     An owner's own codes, and the "does this user already hold one"
 *     check for a program.
 *
 *   affiliateclicks { trackingCodeId, createdAt }
 *     The de-duplication window and a code's click count.
 *   affiliateclicks { createdAt } TTL 90 days
 *     A click is evidence, not a permanent record — see the model's comment.
 *   affiliateclickclaims { expiresAt } TTL
 *     Per-code/visitor transaction locks retire after 90 idle days. Their
 *     unique _id serializes concurrent clicks without locking other visitors.
 *   affiliaterewardjobs { dueAt }
 *     Commission creation and refund sync retries, independently of loyalty.
 *
 *   orders { attribution.affiliateId, createdAt } sparse
 *   orders { attribution.ownerUserId, createdAt } sparse
 *     An affiliate's or a code owner's own order history, once orders start
 *     carrying attribution (P0-2). Sparse because most orders never will.
 *
 * Stores that leave Mongoose `autoIndex` on get all of them on the next boot;
 * this script exists for deployments that run with MONGODB_AUTO_INDEX=false,
 * and for the worktree-local test databases this phase's own DB suite runs
 * against.
 *
 * Usage:
 *   node --env-file=.env scripts/migrate-affiliate-indexes.mjs            (apply)
 *   node --env-file=.env scripts/migrate-affiliate-indexes.mjs --dry-run  (report only)
 */

const DRY_RUN = process.argv.includes("--dry-run");

const ENSURE_AFFILIATES = [
  { name: "userId_1", key: { userId: 1 }, options: { unique: true } },
  { name: "status_1_createdAt_-1", key: { status: 1, createdAt: -1 } },
];

const ENSURE_TRACKING_CODES = [
  { name: "code_1", key: { code: 1 }, options: { unique: true } },
  { name: "ownerUserId_1_program_1", key: { ownerUserId: 1, program: 1 } },
];

const ENSURE_AFFILIATE_CLICKS = [
  {
    name: "trackingCodeId_1_createdAt_-1",
    key: { trackingCodeId: 1, createdAt: -1 },
  },
  {
    name: "createdAt_1",
    key: { createdAt: 1 },
    options: { expireAfterSeconds: 90 * 24 * 60 * 60 },
  },
];

const ENSURE_ORDERS = [
  {
    name: "attribution.affiliateId_1_createdAt_-1",
    key: { "attribution.affiliateId": 1, createdAt: -1 },
    options: { sparse: true },
  },
  {
    name: "attribution.ownerUserId_1_createdAt_-1",
    key: { "attribution.ownerUserId": 1, createdAt: -1 },
    options: { sparse: true },
  },
];

/**
 * Collections that must exist before the first write, so this migration
 * creates them rather than skipping — a fresh install only creates a
 * collection on its first insert, and the unique index on `trackingcodes` is
 * the uniqueness guarantee `isTrackingCodeAvailable` relies on.
 */
const ENSURE_CLICK_CLAIMS = [
  { name: "expiresAt_1", key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
];
const ENSURE_REWARD_JOBS = [{ name: "dueAt_1", key: { dueAt: 1 } }];
const CREATE_IF_MISSING = new Set(["affiliates", "trackingcodes", "affiliateclicks", "affiliateclickclaims", "affiliaterewardjobs"]);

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
    ["affiliates", ENSURE_AFFILIATES],
    ["trackingcodes", ENSURE_TRACKING_CODES],
    ["affiliateclicks", ENSURE_AFFILIATE_CLICKS],
    ["affiliateclickclaims", ENSURE_CLICK_CLAIMS],
    ["affiliaterewardjobs", ENSURE_REWARD_JOBS],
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
