import { MongoClient } from 'mongodb';
import { pathToFileURL } from 'node:url';

const OPEN = ['unassigned', 'assigned', 'picked_up', 'failed_attempt'];
const activeJobFilter = { $or: [{status: {$in: OPEN}}, {status: 'returned', returnReceivedAt: {$exists: false}}] };

/** Run with dispatch and carrier workers paused; no carrier or wallet calls. */
export async function migrateShippingDelivery(db, {dryRun = false} = {}) {
  const bookings = new Map();
  let conflicts = 0;
  const remember = (row, owner) => {
    if (!row.orderId || !row.subOrderId) { conflicts++; return; }
    const key = `${row.orderId}:${row.subOrderId}`;
    if (bookings.has(key) && bookings.get(key).owner !== owner) conflicts++;
    else bookings.set(key, {_id: key, owner, orderId: row.orderId, subOrderId: row.subOrderId, createdAt: new Date()});
  };
  for await (const job of db.collection('deliveryjobs').find(activeJobFilter, {projection: {orderId:1,subOrderId:1}})) remember(job, `rider:${job._id}`);
  for await (const row of db.collection('shipments').find({provider: {$exists:true}, 'purchase.state': {$in:['purchased','purchasing','failed']}, $or:[{'purchase.state':{$in:['purchased','purchasing']}},{providerTransactionId:{$type:'string'}},{providerOrderId:{$type:'string'}},{trackingNumber:{$type:'string'}}]}, {projection:{orderId:1,subOrderId:1,bookingSequence:1}})) remember(row, `carrier:${row._id}:${row.bookingSequence ?? 0}`);
  for (const row of bookings.values()) {
    const previous = await db.collection('consignmentbookings').findOne({_id:row._id});
    if (previous && previous.owner !== row.owner) conflicts++;
  }
  if (conflicts) throw new Error(`Resolve ${conflicts} conflicting or unscoped parcel bookings before migrating. Nothing was changed.`);
  const jobs = db.collection('deliveryjobs');
  const report = {dryRun, bookings: bookings.size, jobs: await jobs.countDocuments({}), riders: await db.collection('riderprofiles').countDocuments({}), legacyAccounts: await db.collection('shipments').countDocuments({provider:{$exists:true},'purchase.state':'purchased',accountId:{$exists:false}})};
  if (dryRun) return report;

  // Backfill before creating the new unique guard; never delete job history.
  await jobs.updateMany({}, [{$set:{active:{$or:[{$in:['$status',OPEN]},{$and:[{$eq:['$status','returned']},{$eq:[{$ifNull:['$returnReceivedAt',null]},null]}]}]}}}]);
  await jobs.createIndex({orderId:1,subOrderId:1}, {name:'one_active_delivery_per_consignment',unique:true,partialFilterExpression:{active:true}});
  const indexes = await jobs.indexes();
  if (indexes.some(i=>i.name==='orderId_1_subOrderId_1')) await jobs.dropIndex('orderId_1_subOrderId_1');
  for (const row of bookings.values()) await db.collection('consignmentbookings').updateOne({_id:row._id},{$setOnInsert:row},{upsert:true});
  await db.collection('shipments').updateMany({provider:{$exists:true},status:{$in:['shipped','in_transit','delivered']},orderSyncPending:{$exists:false}},{$set:{orderSyncPending:true}});
  await db.collection('shipments').createIndex({orderSyncPending:1,status:1,lastSyncedAt:1},{partialFilterExpression:{orderSyncPending:true}});
  for await (const profile of db.collection('riderprofiles').find({}, {projection:{userId:1}})) {
    const openJobs = await jobs.countDocuments({riderId:profile.userId,status:{$in:OPEN}});
    await db.collection('riderprofiles').updateOne({_id:profile._id},{$set:{openJobs}});
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = new MongoClient(process.env.MONGODB_URI, {serverSelectionTimeoutMS:10000});
  try { await client.connect(); console.log(JSON.stringify(await migrateShippingDelivery(client.db(process.env.MONGODB_DB_NAME || undefined), {dryRun:process.argv.includes('--dry-run')}))); }
  catch (error) { console.error(error.message); process.exitCode=1; }
  finally { await client.close(); }
}
