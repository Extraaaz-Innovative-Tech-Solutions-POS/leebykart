import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export const COUPON_USE_INDEXES = [
  [{ activeKey: 1 }, { name: "activeKey_1", unique: true, partialFilterExpression: { activeKey: { $gt: "" } } }],
  [{ couponId: 1, state: 1, shopperKeys: 1 }, { name: "couponId_1_state_1_shopperKeys_1" }],
  [{ orderId: 1 }, { name: "orderId_1", unique: true, partialFilterExpression: { state: "used", orderId: { $exists: true } } }],
  [{ state: 1, bound: 1, expiresAt: 1 }, { name: "state_1_bound_1_expiresAt_1" }],
];

/** Add indexes and preserve the uses promised to legacy in-flight payments. */
export async function migrateCouponReservations(db, { dryRun = false } = {}) {
  const report = { collections: 0, indexes: 0, orders: 0, attempts: 0, codeCollisions: 0 };
  const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name));
  for (const name of ["couponuses", "promotioncodeguards"]) {
    if (!names.has(name)) {
      report.collections++;
      if (!dryRun) await db.createCollection(name);
    }
  }
  const indexes = names.has("couponuses") ? await db.collection("couponuses").indexes() : [];
  for (const [key, options] of COUPON_USE_INDEXES) {
    const existing = indexes.find(index => index.name === options.name);
    if (existing) {
      if (JSON.stringify(existing.key) !== JSON.stringify(key) || Boolean(existing.unique) !== Boolean(options.unique) ||
          JSON.stringify(existing.partialFilterExpression) !== JSON.stringify(options.partialFilterExpression)) throw new Error(`Conflicting couponuses index ${options.name}; resolve it before migration`);
    } else {
      report.indexes++;
      if (!dryRun) await db.collection("couponuses").createIndex(key, options);
    }
  }
  // A legitimate affiliate coupon shares its own TrackingCode, and only that.
  report.codeCollisions = await db.collection("coupons").aggregate([
    { $lookup: { from: "trackingcodes", localField: "code", foreignField: "code", as: "tracking" } },
    { $unwind: "$tracking" },
    { $match: { $expr: { $not: [{ $and: [{ $eq: ["$source", "affiliate"] }, { $eq: ["$trackingCodeId", "$tracking._id"] }, { $eq: ["$affiliateId", "$tracking.affiliateId"] }] }] } } },
    { $count: "n" },
  ]).next().then(row => row?.n || 0);
  // Report collisions, never delete an existing coupon or attribution link.
  for (const [collection, prefix, filter, couponPath] of [
    ["orders", "order", { "coupon.couponId": { $exists: true, $ne: null }, "coupon.reservationId": { $exists: false }, "coupon.usageIncremented": { $ne: true }, status: { $ne: "cancelled" }, paymentStatus: "pending" }, "coupon"],
    ["checkoutattempts", "attempt", { "snapshot.coupon.couponId": { $exists: true, $ne: null }, "snapshot.coupon.reservationId": { $exists: false }, status: { $in: ["open", "finalizing"] } }, "snapshot.coupon"],
  ]) {
    const cursor = db.collection(collection).find(filter);
    for await (const row of cursor) {
      const source = prefix === "order" ? row : row.snapshot;
      const couponId = new mongoose.Types.ObjectId(String(source.coupon.couponId));
      if (!(await db.collection("coupons").findOne({ _id: couponId }, { projection: { _id: 1 } }))) continue;
      report[prefix === "order" ? "orders" : "attempts"]++;
      if (dryRun) continue;
      const session = db.client.startSession();
      try {
        await session.withTransaction(async () => {
          const shopper = row.customerId || source.customerId;
          const email = (row.guestEmail || source.guestEmail || "").trim().toLowerCase();
          const id = row._id;
          await db.collection("couponuses").updateOne({ _id: id }, { $setOnInsert: {
            couponId, activeKey: `legacy:${prefix}:${id}`, state: "held", bound: true,
            shopperKeys: [...(shopper ? [`u_${shopper}`] : []), ...(email ? [`e_${createHash("sha256").update(email).digest("hex")}`] : [])],
            expiresAt: new Date(Date.now() + 30 * 60_000), createdAt: new Date(), updatedAt: new Date(),
          } }, { upsert: true, session });
          await db.collection(collection).updateOne({ _id: id, [`${couponPath}.reservationId`]: { $exists: false } }, { $set: { [`${couponPath}.reservationId`]: String(id) } }, { session });
          if (shopper) await db.collection("coupons").updateOne({ _id: couponId }, { $unset: { [`holds.c_${shopper}`]: "" } }, { session });
        });
      } finally { await session.endSession(); }
    }
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await mongoose.connect(process.env.MONGODB_URI, { ...(process.env.MONGODB_DB_NAME ? { dbName: process.env.MONGODB_DB_NAME } : {}), autoIndex: false });
    console.log(JSON.stringify(await migrateCouponReservations(mongoose.connection.db, { dryRun: process.argv.includes("--dry-run") }), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
  finally { await mongoose.disconnect(); }
}
