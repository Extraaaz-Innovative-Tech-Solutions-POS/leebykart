import mongoose from "mongoose";

/**
 * Index migration for the Bangladeshi gateways (3.2)
 * ==================================================
 *
 * Creates the unique indexes SSLCommerz, bKash and PayMate rely on. Each is the key a
 * gateway's notification, the payer's return and the expiry sweep all find a
 * payment by, and each is UNIQUE so one gateway reference can never point at
 * two orders (or two checkout attempts, or two platform payments) — the
 * idempotency of every settlement rests on it. Partial on `$gt: ""`, the
 * codebase's pattern for a string reference, so the many rows without one do
 * not collide.
 *
 * Safe to re-run. Stores that leave Mongoose `autoIndex` on get the indexes
 * on the next boot; this script is for deployments running with
 * MONGODB_AUTO_INDEX=false, and for any store with orders paid through either
 * gateway before `gatewayRefs` existed.
 *
 *   orders            — gatewayRefs: every bKash and SSLCommerz reference an
 *                       order holds (checkout, pay link, pre-order balance),
 *                       as `<kind>:<value>`, under ONE unique index
 *                       (lib/payments/gateway-refs.ts). One index each took
 *                       `orders` past MongoDB's 64 a collection may hold.
 *                       First the list is filled in from the fields on
 *                       orders that have one, then the index is built, then
 *                       the ten one-field indexes a pre-release 3.2 database
 *                       may have built are dropped (named below).
 *   checkoutattempts  — gateway.sslcommerzTranId, gateway.bkashPaymentId,
 *                       gateway.bkashMerchantInvoiceNumber, gateway.paymateTranId
 *   platformpayments  — sslcommerzTranId, bkashPaymentId (partial on `$type: "string"`, as
 *                       every key there is: the field defaults to null)
 *
 * Reports only, unless told to --apply.
 *
 * Usage:
 *   pnpm db:migrate bd-payment-indexes             # create what is missing
 *   pnpm db:migrate bd-payment-indexes --dry-run   # report only
 *   node --env-file=.env scripts/migrate-bd-payment-indexes.mjs           (report)
 *   node --env-file=.env scripts/migrate-bd-payment-indexes.mjs --apply   (create)
 */

const APPLY = process.argv.includes("--apply");

// lib/payments/gateway-refs.ts's table: the order field, and the kind of
// reference it holds.
const ORDER_REF_FIELDS = [
  ["bkashPaymentId", "bkash:payment"],
  ["payLinkBkashPaymentId", "bkash:payment"],
  ["preorderBalanceBkashPaymentId", "bkash:payment"],
  ["bkashMerchantInvoiceNumber", "bkash:invoice"],
  ["payLinkBkashInvoiceNumber", "bkash:invoice"],
  ["preorderBalanceBkashInvoiceNumber", "bkash:invoice"],
  ["bkashTrxId", "bkash:trx"],
  ["sslcommerzTranId", "sslcommerz:tran"],
  ["payLinkSslcommerzTranId", "sslcommerz:tran"],
  ["preorderBalanceSslcommerzTranId", "sslcommerz:tran"],
];

// The one-field indexes `gatewayRefs_1` replaces, as a pre-release 3.2 build
// named them. PayMate came after `gatewayRefs` and never had any.
const SUPERSEDED_ORDER_INDEXES = ORDER_REF_FIELDS.map(([field]) => `${field}_1`);

ORDER_REF_FIELDS.push(
  ["paymateTranId", "paymate:tran"],
  ["payLinkPaymateTranId", "paymate:tran"],
  ["preorderBalancePaymateTranId", "paymate:tran"],
  ["paymatePaymentId", "paymate:payment"],
  ["payLinkPaymatePaymentId", "paymate:payment"],
  ["preorderBalancePaymatePaymentId", "paymate:payment"],
);

/** Fill `gatewayRefs` in from the fields, on every order that holds one (an update pipeline, one write). */
async function fillOrderGatewayRefs(orders) {
  const holdsOne = { $or: ORDER_REF_FIELDS.map(([field]) => ({ [field]: { $gt: "" } })) };
  const entries = ORDER_REF_FIELDS.map(([field, kind]) => ({
    $cond: [{ $gt: [`$${field}`, ""] }, [{ $concat: [`${kind}:`, `$${field}`] }], []],
  }));
  const missing = await orders.countDocuments({
    ...holdsOne,
    $expr: { $not: { $setIsSubset: [{ $setUnion: entries }, { $ifNull: ["$gatewayRefs", []] }] } },
  });
  if (!APPLY) {
    console.log(`  ${missing ? "+ would fill" : "= nothing to fill:"} orders.gatewayRefs${missing ? ` on ${missing} order(s)` : ""}`);
    return;
  }
  if (!missing) {
    console.log("  = orders.gatewayRefs already filled");
    return;
  }
  const result = await orders.updateMany(holdsOne, [
    { $set: { gatewayRefs: { $setUnion: [{ $ifNull: ["$gatewayRefs", []] }, ...entries] } } },
  ]);
  console.log(`  + filled orders.gatewayRefs on ${result.modifiedCount} order(s)`);
}

const uniqueString = (field) => ({
  unique: true,
  partialFilterExpression: { [field]: { $gt: "" } },
});

// Names and options match what Mongoose derives from the schemas, so a later
// autoIndex boot sees them as already present rather than as conflicts.
const ENSURE = [
  [
    "orders",
    [
      {
        name: "gatewayRefs_1",
        key: { gatewayRefs: 1 },
        options: uniqueString("gatewayRefs"),
      },
    ],
  ],
  [
    "checkoutattempts",
    [
      {
        name: "gateway.sslcommerzTranId_1",
        key: { "gateway.sslcommerzTranId": 1 },
        options: uniqueString("gateway.sslcommerzTranId"),
      },
      {
        name: "gateway.bkashPaymentId_1",
        key: { "gateway.bkashPaymentId": 1 },
        options: uniqueString("gateway.bkashPaymentId"),
      },
      {
        name: "gateway.bkashMerchantInvoiceNumber_1",
        key: { "gateway.bkashMerchantInvoiceNumber": 1 },
        options: uniqueString("gateway.bkashMerchantInvoiceNumber"),
      },
      {
        name: "gateway.paymateTranId_1",
        key: { "gateway.paymateTranId": 1 },
        options: uniqueString("gateway.paymateTranId"),
      },
    ],
  ],
  [
    "platformpayments",
    [
      {
        name: "sslcommerzTranId_1",
        key: { sslcommerzTranId: 1 },
        options: {
          unique: true,
          partialFilterExpression: { sslcommerzTranId: { $type: "string" } },
        },
      },
      {
        name: "bkashPaymentId_1",
        key: { bkashPaymentId: 1 },
        options: {
          unique: true,
          partialFilterExpression: { bkashPaymentId: { $type: "string" } },
        },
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
    `${APPLY ? "🚀 Applying" : "🔍 Dry run"} on database "${db.databaseName}"`,
  );

  let created = 0;
  let failed = 0;
  await fillOrderGatewayRefs(db.collection("orders"));

  for (const [collectionName, wanted] of ENSURE) {
    const collection = db.collection(collectionName);
    const existing = await collection.indexes().catch(() => []);
    const byName = new Set(existing.map((index) => index.name));
    for (const { name, key, options = {} } of wanted) {
      if (byName.has(name)) {
        console.log(`  = ${collectionName}.${name} already present`);
        continue;
      }
      if (!APPLY) {
        console.log(`  + would create ${collectionName}.${name} ${JSON.stringify(key)}`);
        created += 1;
        continue;
      }
      try {
        // background: true keeps a live storefront serving while it builds.
        await collection.createIndex(key, { name, background: true, ...options });
        console.log(`  + created ${collectionName}.${name} ${JSON.stringify(key)}`);
        created += 1;
      } catch (error) {
        // A duplicate reference already in the data is a finding to look at,
        // and it should not cost the store every other index.
        failed += 1;
        console.error(
          `  ✗ ${collectionName}.${name} not created: ${error?.message || error}`,
        );
      }
    }
  }

  // Only once the one index stands: until then the one-field ones are the guard.
  const orders = db.collection("orders");
  const orderIndexes = new Set((await orders.indexes().catch(() => [])).map((index) => index.name));
  let dropped = 0;
  if (orderIndexes.has("gatewayRefs_1") || !APPLY) {
    for (const name of SUPERSEDED_ORDER_INDEXES.filter((index) => orderIndexes.has(index))) {
      if (!APPLY) {
        console.log(`  - would drop orders.${name} (replaced by gatewayRefs_1)`);
      } else {
        await orders.dropIndex(name);
        console.log(`  - dropped orders.${name} (replaced by gatewayRefs_1)`);
      }
      dropped += 1;
    }
  }

  console.log(
    APPLY
      ? `✅ Done — ${created} index(es) created${dropped ? `, ${dropped} dropped` : ""}${failed ? `, ${failed} failed` : ""}.`
      : `✅ Dry run complete — ${created} index(es) would be created. Run with --apply to create them.`,
  );
  await mongoose.disconnect();
  if (failed) process.exit(1);
}

run().catch(async (error) => {
  console.error("❌ Migration failed:", error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
