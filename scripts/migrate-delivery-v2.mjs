import mongoose from "mongoose";

/**
 * Delivery v2 data migration (3.1)
 * ================================
 *
 * Brings the delivery collections in line with the v2 schemas, in two steps,
 * both safe to re-run:
 *
 * 1. Indexes. Purely additive. Stores that leave Mongoose `autoIndex` on get
 *    them on the next boot; this is for MONGODB_AUTO_INDEX=false.
 *
 *      deliveryjobs        { point: "2dsphere" }, { status, branchId, dueBy }
 *      riderpresences      { point: "2dsphere" }
 *      riderdutysessions   one open session per rider (partial unique), overlap reads
 *      dispatchleases      TTL on expiresAt
 *      audit_logs          { subjectUserId, createdAt, _id }
 *
 * 2. Backfill what the engine reads, writing only what is missing:
 *
 *      - `point` on each rider's latest position and on each job's destination,
 *        from `lat`/`lng` (GeoJSON is [lng, lat]; a destination at 0,0 is "no pin").
 *      - `openJobs` on each rider profile, counted from the open jobs they hold.
 *      - `subjectUserId` on audit rows that carry `metadata.riderId`.
 *
 *    Audit rows are written through the native collection: the model's
 *    write-once guard covers Mongoose calls and would refuse these updates.
 *
 * Usage:
 *   node --env-file=.env scripts/migrate-delivery-v2.mjs            (apply)
 *   node --env-file=.env scripts/migrate-delivery-v2.mjs --dry-run  (report only)
 */
const DRY_RUN = process.argv.includes("--dry-run");

const OPEN_JOB_STATUSES = ["unassigned", "assigned", "picked_up", "failed_attempt"];

// Names and keys match what Mongoose derives from the schemas, so a later
// autoIndex boot sees them as already present rather than as conflicts.
const INDEXES = [
  { collection: "deliveryjobs", name: "point_2dsphere", key: { point: "2dsphere" } },
  {
    collection: "deliveryjobs",
    name: "status_1_branchId_1_dueBy_1",
    key: { status: 1, branchId: 1, dueBy: 1 },
  },
  {
    collection: "deliveryjobs",
    name: "status_1_offer.expiresAt_1",
    key: { status: 1, "offer.expiresAt": 1 },
    options: { partialFilterExpression: { "offer.expiresAt": { $exists: true } } },
  },
  {
    collection: "deliveryjobs",
    name: "offer.riderId_1_offer.expiresAt_1",
    key: { "offer.riderId": 1, "offer.expiresAt": 1 },
    options: { partialFilterExpression: { "offer.riderId": { $exists: true } } },
  },
  { collection: "orders", name: "subOrders.status_1__id_1", key: { "subOrders.status": 1, _id: 1 } },
  { collection: "riderpresences", name: "point_2dsphere", key: { point: "2dsphere" } },
  {
    collection: "riderdutysessions",
    name: "riderId_1",
    key: { riderId: 1 },
    options: { unique: true, partialFilterExpression: { open: true } },
  },
  {
    collection: "riderdutysessions",
    name: "riderId_1_startedAt_1_endedAt_1",
    key: { riderId: 1, startedAt: 1, endedAt: 1 },
  },
  {
    collection: "dispatchleases",
    name: "expiresAt_1",
    key: { expiresAt: 1 },
    options: { expireAfterSeconds: 0 },
  },
  {
    collection: "audit_logs",
    name: "subjectUserId_1_createdAt_-1__id_-1",
    key: { subjectUserId: 1, createdAt: -1, _id: -1 },
  },
];

async function ensureIndexes(db) {
  let created = 0;
  let failed = 0;
  for (const { collection, name, key, options } of INDEXES) {
    const existing = await db
      .collection(collection)
      .indexes()
      .catch(() => []);
    if (existing.some((index) => index.name === name)) {
      console.log(`  = ${collection}.${name} already present`);
      continue;
    }
    if (DRY_RUN) {
      console.log(`  + would create ${collection}.${name} ${JSON.stringify(key)}`);
      created += 1;
      continue;
    }
    try {
      await db.collection(collection).createIndex(key, { name, background: true, ...options });
      console.log(`  + created ${collection}.${name} ${JSON.stringify(key)}`);
      created += 1;
    } catch (error) {
      failed += 1;
      console.error(`  ✗ ${collection}.${name} not created: ${error?.message || error}`);
    }
  }
  return { created, failed };
}

/** Counts what a filter matches; applies the pipeline update unless this is a dry run. */
async function backfillWith(collection, label, filter, pipeline) {
  if (DRY_RUN) {
    const rows = await collection.countDocuments(filter);
    console.log(`  would write ${label} on ${rows} row(s)`);
    return;
  }
  const result = await collection.updateMany(filter, pipeline);
  console.log(`  wrote ${label} on ${result.modifiedCount ?? 0} row(s)`);
}

async function backfillPoints(db) {
  await backfillWith(
    db.collection("riderpresences"),
    "point",
    {
      point: { $exists: false },
      lat: { $type: "number" },
      lng: { $type: "number" },
    },
    [{ $set: { point: { type: "Point", coordinates: ["$lng", "$lat"] } } }],
  );
  await backfillWith(
    db.collection("deliveryjobs"),
    "point",
    {
      point: { $exists: false },
      "destination.lat": { $type: "number" },
      "destination.lng": { $type: "number" },
      $nor: [{ "destination.lat": 0, "destination.lng": 0 }],
    },
    [
      {
        $set: {
          point: { type: "Point", coordinates: ["$destination.lng", "$destination.lat"] },
        },
      },
    ],
  );
}

async function backfillOpenJobs(db) {
  const profiles = db.collection("riderprofiles");
  const missing = { openJobs: { $exists: false } };
  const counts = new Map();
  for await (const row of db.collection("deliveryjobs").aggregate([
    { $match: { riderId: { $exists: true }, status: { $in: OPEN_JOB_STATUSES } } },
    { $group: { _id: "$riderId", count: { $sum: 1 } } },
  ])) {
    counts.set(String(row._id), row.count);
  }

  let rows = 0;
  let ops = [];
  const flush = async () => {
    if (ops.length === 0) return;
    const result = await profiles.bulkWrite(ops, { ordered: false });
    rows += result.modifiedCount ?? 0;
    ops = [];
  };
  for await (const profile of profiles.find(missing, { projection: { userId: 1 } })) {
    const openJobs = counts.get(String(profile.userId)) ?? 0;
    if (DRY_RUN) {
      rows += 1;
      continue;
    }
    // `missing` stays in the filter: a counter the app has started keeping is not overwritten.
    ops.push({
      updateOne: { filter: { _id: profile._id, ...missing }, update: { $set: { openJobs } } },
    });
    if (ops.length >= 200) await flush();
  }
  await flush();
  console.log(`  ${DRY_RUN ? "would write" : "wrote"} openJobs on ${rows} rider profile(s)`);
}

async function backfillAuditSubjects(db) {
  const riderId = "$metadata.riderId";
  await backfillWith(
    db.collection("audit_logs"),
    "subjectUserId",
    {
      subjectUserId: { $exists: false },
      "metadata.riderId": { $exists: true },
      $expr: {
        $or: [
          { $eq: [{ $type: riderId }, "objectId"] },
          {
            $and: [
              { $eq: [{ $type: riderId }, "string"] },
              { $regexMatch: { input: riderId, regex: "^[0-9a-fA-F]{24}$" } },
            ],
          },
        ],
      },
    },
    [{ $set: { subjectUserId: { $toObjectId: riderId } } }],
  );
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
  console.log(`${DRY_RUN ? "🔍 Dry run" : "🚀 Applying"} on database "${db.databaseName}"`);

  console.log("-- indexes --");
  const { created, failed } = await ensureIndexes(db);

  console.log("-- points --");
  await backfillPoints(db);
  console.log("-- openJobs --");
  await backfillOpenJobs(db);
  console.log("-- audit subjectUserId --");
  await backfillAuditSubjects(db);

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
