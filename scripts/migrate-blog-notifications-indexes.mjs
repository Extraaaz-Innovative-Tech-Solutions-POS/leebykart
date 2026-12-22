import mongoose from "mongoose";

/**
 * Index migration for blog post emails (3.2, November 2026)
 * ========================================================
 *
 * Creates the indexes the blog's new-post emails rely on.
 * Purely additive: nothing is dropped and nothing is rebuilt, so it is safe to
 * re-run and safe to run on a store that is already up to date.
 *
 * Stores that leave Mongoose `autoIndex` on get them on the next boot. This
 * script exists for deployments running with MONGODB_AUTO_INDEX=false — there,
 * an index that no migration creates is an index the store never gets, and the
 * unique one on `blognotificationjobs { postId, email }` is what keeps a post
 * from being sent to one address twice.
 *
 *   blognotificationjobs { postId, email } unique, { status, nextAttemptAt },
 *   { status, leaseUntil }, { postId, status }, { lastAttemptAt }, { email }
 *     One email per post per address; the worker's two claims; a post's counts;
 *     the per-minute pace; erasing an address.
 *
 *   blogposts { notifySubscribers, notificationQueuedAt }
 *     The sweep for posts that asked to notify and are not queued yet.
 *
 * Usage:
 *   node --env-file=.env scripts/migrate-blog-notifications-indexes.mjs            (apply)
 *   node --env-file=.env scripts/migrate-blog-notifications-indexes.mjs --dry-run  (report only)
 */
const DRY_RUN = process.argv.includes("--dry-run");
// Names and options match what Mongoose derives from the schema, so a later
// autoIndex boot sees them as already present rather than as conflicts.
const ENSURE = [
  [
    "blognotificationjobs",
    [
      { name: "postId_1_email_1", key: { postId: 1, email: 1 }, options: { unique: true } },
      { name: "status_1_nextAttemptAt_1", key: { status: 1, nextAttemptAt: 1 } },
      { name: "status_1_leaseUntil_1", key: { status: 1, leaseUntil: 1 } },
      { name: "postId_1_status_1", key: { postId: 1, status: 1 } },
      { name: "lastAttemptAt_1", key: { lastAttemptAt: 1 } },
      { name: "email_1", key: { email: 1 } },
    ],
  ],
  [
    "blogposts",
    [
      {
        name: "notifySubscribers_1_notificationQueuedAt_1",
        key: { notifySubscribers: 1, notificationQueuedAt: 1 },
      },
    ],
  ],
];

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
  let failed = 0;
  for (const [collectionName, wanted] of ENSURE) {
    const collection = db.collection(collectionName);
    const existing = await collection.indexes().catch(() => []);
    const byName = new Set(existing.map((index) => index.name));
    for (const { name, key, options = {} } of wanted) {
      if (byName.has(name)) {
        console.log(`  = ${collectionName}.${name} already present`);
        continue;
      }
      if (DRY_RUN) {
        console.log(`  + would create ${collectionName}.${name} ${JSON.stringify(key)}`);
        created += 1;
        continue;
      }
      try {
        await collection.createIndex(key, { name, background: true, ...options });
        console.log(`  + created ${collectionName}.${name} ${JSON.stringify(key)}`);
        created += 1;
      } catch (error) {
        failed += 1;
        console.error(
          `  ✗ ${collectionName}.${name} not created: ${error?.message || error}`,
        );
      }
    }
  }

  console.log(
    DRY_RUN
      ? `✅ Dry run complete — ${created} index(es) would be created.`
      : `✅ Done — ${created} index(es) created${failed ? `, ${failed} failed` : ""}.`,
  );
  await mongoose.disconnect();
  if (failed) process.exit(1);
}

run().catch(async (error) => {
  console.error("❌ Migration failed:", error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
