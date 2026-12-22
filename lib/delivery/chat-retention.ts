import { connectDB } from "@/lib/db";
import { DeliveryChat, type IDeliveryChat } from "@/models/delivery-chat.model";
import { DeliveryChatMessage } from "@/models/delivery-chat-message.model";
import { DeliveryJob } from "@/models/delivery-job.model";
import { addDays } from "./onboarding-settings";
import { CHAT_JOB_FIELDS, loadChatOrder, recordChatState, stateOfChat, type ChatJobRow } from "./chat-state";

/**
 * Deleting rider chats once they are no longer needed (the Rider chat run):
 * a chat and its messages go `RIDER_CHAT_RETENTION_DAYS` after it closed.
 * Called by the delivery retention sweep (retention.ts).
 *
 * A chat is dated from the `closedAt` it was stamped with when it was first
 * seen closed. One nobody read after the job ended has no stamp: the sweep
 * looks at chats made that long ago, works out from the job whether
 * they closed, and stamps those that did (those still open are looked at again
 * a week later). Each run does a batch; the rest wait for the next.
 */
export const RIDER_CHAT_RETENTION_DAYS = 90;
const RECHECK_DAYS = 7;
const BATCH = 200;

export async function purgeDeliveryChats(now: Date = new Date()): Promise<number> {
  await connectDB();
  const cutoff = addDays(now, -RIDER_CHAT_RETENTION_DAYS);

  // ---- chats whose closing nobody saw
  const unsettled = await DeliveryChat.find({
    closedAt: { $exists: false },
    createdAt: { $lte: cutoff },
    $or: [{ purgeCheckedAt: { $exists: false } }, { purgeCheckedAt: { $lte: addDays(now, -RECHECK_DAYS) } }],
  })
    .limit(BATCH)
    .lean<Array<IDeliveryChat & { purgeCheckedAt?: Date }>>();
  for (const chat of unsettled) {
    const job = await DeliveryJob.findById(chat.jobId).select(CHAT_JOB_FIELDS).lean<ChatJobRow | null>();
    if (!job) {
      // The job is gone: so is the reason for the chat.
      await DeliveryChat.updateOne({ _id: chat._id }, { $set: { closedAt: now, closedReason: "cancelled" } });
      continue;
    }
    const state = stateOfChat(chat, job, await loadChatOrder(job.orderId));
    if (state.open) await DeliveryChat.updateOne({ _id: chat._id }, { $set: { purgeCheckedAt: now } });
    else await recordChatState(chat, state);
  }

  // ---- chats closed for long enough
  const expired = await DeliveryChat.find({ closedAt: { $lte: cutoff } })
    .select("_id")
    .limit(BATCH)
    .lean<Array<{ _id: unknown }>>();
  if (!expired.length) return 0;
  const ids = expired.map((chat) => chat._id);
  await DeliveryChatMessage.deleteMany({ chatId: { $in: ids } });
  const removed = await DeliveryChat.deleteMany({ _id: { $in: ids } });
  return removed.deletedCount ?? ids.length;
}
