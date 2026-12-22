import { DeliveryChat, DeliveryChatMessage } from "@/models";

/**
 * A deleted account's rider chats go with it, whichever side it was: the chats
 * it had as a rider or as a customer, and every message in them (the Rider
 * chat run; called by the account clean-up, lib/customers/user-cleanup.ts).
 */
export async function deleteChatsOfUser(userId: string): Promise<void> {
  const chats = await DeliveryChat.find({ $or: [{ riderId: userId }, { customerId: userId }] })
    .select("_id")
    .lean<Array<{ _id: unknown }>>();
  const ids = chats.map((chat) => chat._id);
  if (ids.length) await DeliveryChatMessage.deleteMany({ chatId: { $in: ids } });
  await DeliveryChat.deleteMany({ $or: [{ riderId: userId }, { customerId: userId }] });
}
