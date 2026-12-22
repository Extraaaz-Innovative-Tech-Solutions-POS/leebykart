import type { Types } from "mongoose";
import { createNotification } from "@/lib/notifications/notifications";
import { sendPushToUser } from "@/lib/notifications/push-notifications";
import { Notification, NotificationType, NOTIFICATION_TITLE_MAX_LENGTH } from "@/models/notification.model";
import { customerLocale, deliveryCopy, riderLocale } from "./copy";

/**
 * The news of a rider chat (the Rider chat run, chat.ts): a message from the
 * rider reaches the customer in the shopper app, one from the customer
 * reaches the rider in the Rider app, each by the link that app opens
 * (notification-app.ts files `/rider/…` under the Rider app, the rest under
 * the shopper app; the push adds the device's language to the link).
 *
 * One notification row per chat while it is unread: the next message updates
 * its text instead of adding a row, and every message still sends a push (the
 * push of one chat replaces the last in the tray: they share a tag). Reading
 * the chat marks its row read, so the next message starts a new one. The
 * sender is never notified, and nothing here fails the send.
 */

export const CHAT_PREVIEW_LENGTH = 120;

/** A message cut to a line for a notice: whitespace collapsed, shortened with an ellipsis. */
export function chatPreview(body: string, max = CHAT_PREVIEW_LENGTH): string {
  const line = body.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}

export const firstNameOf = (name?: string | null): string => (name ?? "").trim().split(/\s+/)[0] ?? "";

interface ChatNotice {
  recipientId: string;
  chatId: string;
  title: string;
  message: string;
  link: string;
  data: Record<string, unknown>;
}

async function deliver(input: ChatNotice): Promise<void> {
  // A name can run past the column; the update below, unlike the create, does not shorten it.
  const notice = { ...input, title: chatPreview(input.title, NOTIFICATION_TITLE_MAX_LENGTH) };
  const unread = { type: NotificationType.DELIVERY_CHAT, "data.chatId": notice.chatId, isRead: false };
  const existing = await Notification.findOne({ userId: notice.recipientId, ...unread }).lean<{ _id: Types.ObjectId } | null>();
  if (!existing) {
    await createNotification({
      userId: notice.recipientId,
      type: NotificationType.DELIVERY_CHAT,
      title: notice.title,
      message: notice.message,
      link: notice.link,
      data: notice.data,
      dedupe: unread,
    });
    return;
  }
  await Notification.updateOne({ _id: existing._id }, { $set: { title: notice.title, message: notice.message } });
  await sendPushToUser(notice.recipientId, {
    title: notice.title,
    body: notice.message,
    url: notice.link,
    tag: String(existing._id),
    type: NotificationType.DELIVERY_CHAT,
    notificationId: String(existing._id),
  });
}

/** The customer told that their rider wrote: the rider's first name, and the start of the message. */
export async function notifyCustomerOfRiderMessage(params: {
  chatId: unknown;
  jobId: unknown;
  orderId: unknown;
  customerId: unknown;
  riderName?: string | null;
  body: string;
}): Promise<void> {
  try {
    const say = await deliveryCopy(await customerLocale(String(params.customerId)));
    await deliver({
      recipientId: String(params.customerId),
      chatId: String(params.chatId),
      title: firstNameOf(params.riderName) || say("customer.chat.rider"),
      message: chatPreview(params.body),
      link: `/account/orders/${String(params.orderId)}?riderChat=${String(params.jobId)}`,
      data: { chatId: String(params.chatId), jobId: String(params.jobId), orderId: String(params.orderId), event: "rider_message" },
    });
  } catch (error) {
    console.error("Failed to tell the customer about a rider's chat message", params.chatId, error);
  }
}

/** The rider told that the customer wrote: who and which order, and the start of the message. */
export async function notifyRiderOfCustomerMessage(params: {
  chatId: unknown;
  jobId: unknown;
  orderNumber?: string | null;
  riderId: unknown;
  customerName?: string | null;
  body: string;
}): Promise<void> {
  try {
    const say = await deliveryCopy(await riderLocale(params.riderId));
    const customer = (params.customerName ?? "").trim() || say("rider.chat.customer");
    await deliver({
      recipientId: String(params.riderId),
      chatId: String(params.chatId),
      title: params.orderNumber
        ? say("rider.chat.title", { customer, order: params.orderNumber })
        : say("rider.chat.titleShort", { customer }),
      message: chatPreview(params.body),
      link: `/rider/jobs/${String(params.jobId)}/chat`,
      data: { chatId: String(params.chatId), jobId: String(params.jobId), event: "customer_message" },
    });
  } catch (error) {
    console.error("Failed to tell the rider about a customer's chat message", params.chatId, error);
  }
}

/** The chat read: its unread notice is read too, so the next message makes a new one. */
export async function markChatNoticeRead(recipientId: unknown, chatId: unknown): Promise<void> {
  try {
    await Notification.updateMany(
      { userId: String(recipientId), type: NotificationType.DELIVERY_CHAT, "data.chatId": String(chatId), isRead: false },
      { $set: { isRead: true } },
    );
  } catch (error) {
    console.error("Failed to mark a chat notification read", chatId, error);
  }
}
