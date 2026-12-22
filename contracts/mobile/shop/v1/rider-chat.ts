/**
 * Chat with the rider: text messages between the shopper and the store's own
 * rider who delivers their order. One chat per delivery job and rider, apart
 * from the chat with the store (chat.ts): it is not in GET /chat/conversations
 * and not in its unread count.
 *
 * - Where: GET /orders/{id} carries `riderChats`, one per consignment a rider
 *   has, from the moment a rider is given it. Open the chat from there; its
 *   endpoints are under /orders/{id}/rider-chats/{jobId}. GET /rider-chats
 *   lists the chats with something said, over all orders, for a Messages
 *   screen beside GET /chat/conversations; GET /me/overview's
 *   `unreadRiderChatMessageCount` is their badge.
 * - Open while the rider is on the job: given it, carrying it, after a failed
 *   attempt. It closes for good when the parcel is delivered, goes back to the
 *   store, the order is cancelled, or another rider takes the job (a new chat
 *   with the new rider then appears): `canSend` turns false and `closedReason`
 *   says why (`RIDER_CHAT_CLOSED_REASONS`). A closed chat stays readable.
 * - Only the shopper who placed the order, signed in; a guest has no rider
 *   chat. The rider sees the shopper's name as on the order; the shopper sees
 *   the rider's first name only. Store admins can read a job's chat.
 * - Left out when the store has rider chat off (Settings → Delivery).
 *
 * Sending: text only, up to `RIDER_CHAT_MESSAGE_MAX_LENGTH` characters
 * (trimmed; blank is refused), with a `clientMessageId` the app makes per
 * message (a UUID) and keeps for its retries: a retry answers the message
 * already sent.
 *
 * New messages: a rider's message sends a push (`type` `delivery_chat`, `url`
 * `/{locale}/account/orders/{orderId}?riderChat={jobId}`; the order screen
 * opens the chat it names). While a chat is on screen, ask for GET
 * …/messages again every few seconds, on a push and on returning to the
 * foreground, with the last `ETag` as `If-None-Match`: an unchanged chat
 * answers 304.
 *
 * Read: opening a chat does not mark it read; POST …/read does. `peerReadAt`
 * is when the rider last read it: the shopper's messages up to it are seen.
 *
 * Refusals, as the `reason` of a 409 CONFLICT: `RIDER_CHAT_REASONS`.
 */
import * as z from "zod";

import { ListQuery, listOf } from "./common";

export const RIDER_CHAT_MESSAGE_MAX_LENGTH = 1000;

/**
 * Why a rider chat closed, sent as a plain string (a later version may add a
 * word, read as "closed"): `delivered`, `returned`, `cancelled`, or
 * `reassigned` (another rider took the job).
 */
export const RIDER_CHAT_CLOSED_REASONS = ["delivered", "returned", "cancelled", "reassigned"] as const;

/** `CHAT_CLOSED`: the chat closed (see `closedReason`); read the order again. */
export const RIDER_CHAT_REASONS = ["CHAT_CLOSED"] as const;

/** One rider chat of an order. */
export const RiderChat = z.object({
  jobId: z.string(),
  riderFirstName: z.string().optional(),
  /** The seller whose consignment the rider carries, on an order several sellers ship. */
  vendorName: z.string().optional(),
  /** A message can be sent now. */
  canSend: z.boolean(),
  /** A word of `RIDER_CHAT_CLOSED_REASONS`, once the chat has closed. */
  closedReason: z.string().optional(),
  closedAt: z.string().optional(),
  /** The rider's messages the shopper has not read. */
  unreadCount: z.number().int(),
  /** When the rider last read the chat: the shopper's messages up to it are seen. */
  peerReadAt: z.string().optional(),
  lastMessageAt: z.string().optional(),
});
export type RiderChat = z.infer<typeof RiderChat>;

/** One message, newest first in a page. */
export const RiderChatMessage = z.object({
  id: z.string(),
  /** Written by the shopper; otherwise by the rider. */
  fromMe: z.boolean(),
  body: z.string(),
  clientMessageId: z.string().optional(),
  createdAt: z.string(),
});
export type RiderChatMessage = z.infer<typeof RiderChatMessage>;

/** GET /orders/{id}/rider-chats/{jobId}/messages: newest first, with the chat. */
export const RiderChatMessagesQuery = ListQuery;
export type RiderChatMessagesQuery = z.infer<typeof RiderChatMessagesQuery>;
export const RiderChatMessagePage = listOf(RiderChatMessage).extend({
  chat: RiderChat,
});
export type RiderChatMessagePage = z.infer<typeof RiderChatMessagePage>;

/** POST /orders/{id}/rider-chats/{jobId}/messages */
export const SendRiderChatMessageRequest = z.object({
  message: z.string().min(1).max(RIDER_CHAT_MESSAGE_MAX_LENGTH),
  clientMessageId: z.uuid(),
});
export type SendRiderChatMessageRequest = z.infer<typeof SendRiderChatMessageRequest>;

export const RiderChatSendResult = z.object({
  chat: RiderChat,
  message: RiderChatMessage,
});
export type RiderChatSendResult = z.infer<typeof RiderChatSendResult>;

/** POST /orders/{id}/rider-chats/{jobId}/read: what is still unread in this chat. */
export const RiderChatReadResult = z.object({
  unreadCount: z.number().int(),
});
export type RiderChatReadResult = z.infer<typeof RiderChatReadResult>;

/** One chat in the shopper's list: the chat, the order it is on, and its last message. */
export const RiderChatSummary = RiderChat.extend({
  /** Open it at /orders/{orderId}/rider-chats/{jobId}. */
  orderId: z.string(),
  /** The order's number, as the shopper's orders show it. */
  orderNumber: z.string(),
  /** The last message, shortened. */
  lastMessagePreview: z.string(),
  /** The last message is the shopper's. */
  lastMessageFromMe: z.boolean(),
  lastMessageAt: z.string(),
});
export type RiderChatSummary = z.infer<typeof RiderChatSummary>;

/**
 * GET /rider-chats: the shopper's rider chats with something said, open or
 * closed, the most recent message first. A chat a job's new rider took over
 * from another is left out. Empty while the store has rider chat off. Send the
 * last `ETag` back as `If-None-Match`: an unchanged list answers 304.
 */
export const RiderChatListQuery = ListQuery;
export type RiderChatListQuery = z.infer<typeof RiderChatListQuery>;
export const RiderChatList = listOf(RiderChatSummary).extend({
  /** For the badge: the rider's unread messages over all of the list, not just this page. */
  unreadCount: z.number().int(),
});
export type RiderChatList = z.infer<typeof RiderChatList>;
