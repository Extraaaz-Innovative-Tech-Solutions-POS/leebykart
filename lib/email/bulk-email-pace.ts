import { connectDB, mongoose } from "@/lib/db";

/**
 * The one allowance every bulk email queue draws on: 20 sends in any 60 seconds,
 * store-wide, however many runs overlap (the crons, and the run a save or a bulk
 * send kicks off).
 *
 * Counting recent rows and then sending cannot promise that, because every run
 * that counts at the same moment sees the same number and goes ahead. Here taking
 * a slot is a single conditional write on one document, so MongoDB lets only one
 * run through at a time and the 21st is refused.
 *
 * The document keeps the last 20 send times and nothing else. Losing it costs at
 * most one extra minute's allowance, so it needs no migration and no index.
 */

export const BULK_EMAILS_PER_MINUTE = 20;

const COLLECTION = "bulkemailpace";
const ROW_ID = "bulk-email";
const WINDOW_MS = 60_000;

/**
 * Take the slot for one email that is really about to go. False means the
 * allowance is used up: the caller puts its job back and stops its run.
 */
export async function takeBulkEmailSlot(): Promise<boolean> {
  await connectDB();
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database not connected");
  const pace = db.collection<{ _id: string; slots: Date[] }>(COLLECTION);

  const take = async () => {
    const now = new Date();
    const cutoff = new Date(now.getTime() - WINDOW_MS);
    const { modifiedCount } = await pace.updateOne(
      {
        _id: ROW_ID,
        $expr: {
          $lt: [
            {
              $size: {
                $filter: { input: "$slots", cond: { $gt: ["$$this", cutoff] } },
              },
            },
            BULK_EMAILS_PER_MINUTE,
          ],
        },
      },
      {
        $push: {
          slots: { $each: [now], $slice: -BULK_EMAILS_PER_MINUTE },
        },
      },
    );
    return modifiedCount > 0;
  };

  if (await take()) return true;

  // Refused, or the row does not exist yet. The take above cannot make the row
  // itself: MongoDB refuses `$expr` in an upsert's filter.
  try {
    const { upsertedCount } = await pace.updateOne(
      { _id: ROW_ID },
      { $setOnInsert: { slots: [] } },
      { upsert: true },
    );
    if (upsertedCount === 0) return false;
  } catch (error) {
    // Another run made the row at this moment.
    if ((error as { code?: number } | null)?.code !== 11000) throw error;
  }
  return take();
}
