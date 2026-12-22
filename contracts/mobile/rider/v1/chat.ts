/**
 * Chat with the customer: text messages between the rider and the customer
 * of a job they deliver. One chat per job and rider.
 *
 * - Open: from the moment the job is the rider's (`assigned`) while it is on
 *   its way (`picked_up`, `failed_attempt`). It closes for good when the job
 *   ends (delivered, returned, cancelled, or its order is cancelled while the
 *   rider holds the parcel) or the job is taken off the rider: `canSend`
 *   turns false and `closedReason` says why (`CHAT_CLOSED_REASONS`). A job
 *   given back to the same rider reopens their chat.
 * - A closed chat stays readable to the rider for `RIDER_CHAT_HISTORY_HOURS`,
 *   then leaves GET /chats and its endpoints answer 404.
 * - The customer needs an account to be messaged: on a guest's order the job's
 *   `chat` says `available: false` (`unavailableReason: "GUEST_ORDER"`) and
 *   the chat's endpoints answer 409 `CHAT_UNAVAILABLE`.
 * - The store switches it on and off (Settings → Delivery → Rider chat): GET
 *   /config `chat.enabled`. Off, jobs carry no `chat` and GET /chats is empty.
 * - The customer sees the rider's first name only. Store admins can read a
 *   job's chat; nobody but the rider and the customer writes in it.
 *
 * Sending: text only, up to `CHAT_MESSAGE_MAX_LENGTH` characters (trimmed;
 * blank is refused). Every send carries an `Idempotency-Key`, one per message
 * and kept for its retries: a retry answers the message already sent.
 *
 * New messages: a customer's message sends a push (`type` `delivery_chat`,
 * `url` `/{locale}/rider/jobs/{id}/chat`, devices.ts). While a chat is on
 * screen, ask for GET /jobs/{id}/chat/messages again every few seconds, on a
 * push and on returning to the foreground, with the last `ETag` as
 * `If-None-Match`: an unchanged chat answers 304. GET /chats takes an ETag the
 * same way.
 *
 * Read: opening a chat does not mark it read; POST /jobs/{id}/chat/read does.
 * `peerReadAt` is when the customer last read it: the rider's messages sent at
 * or before it are seen.
 *
 * Refusals, as the `reason` of a 409 CONFLICT: `CHAT_REASONS`.
 */
import * as z from "zod";

import { ListQuery, listOf } from "./common";
import { JobChat, JobStatus } from "./jobs";

export const CHAT_MESSAGE_MAX_LENGTH = 1000;

/** How long a closed chat stays in GET /chats and readable to the rider. */
export const RIDER_CHAT_HISTORY_HOURS = 24;

/**
 * - `CHAT_CLOSED`: the chat closed (see `closedReason`); read it again.
 * - `CHAT_UNAVAILABLE`: the customer cannot be messaged (`unavailableReason`).
 */
export const CHAT_REASONS = ["CHAT_CLOSED", "CHAT_UNAVAILABLE"] as const;
export type ChatReason = (typeof CHAT_REASONS)[number];

/** One message, newest first in a page. */
export const ChatMessage = z.object({
  id: z.string(),
  /** Written by the rider; otherwise by the customer. */
  fromMe: z.boolean(),
  body: z.string(),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

/** A chat as GET /chats lists it, and at the head of its messages. */
export const ChatSummary = JobChat.extend({
  jobId: z.string(),
  orderNumber: z.string().optional(),
  jobStatus: JobStatus,
  /** The customer's name, as on the job. */
  customerName: z.string(),
  lastMessage: z
    .object({
      body: z.string(),
      fromMe: z.boolean(),
      at: z.string(),
    })
    .optional(),
});
export type ChatSummary = z.infer<typeof ChatSummary>;

/**
 * GET /chats: the chats of the rider's open jobs, and those closed within
 * `RIDER_CHAT_HISTORY_HOURS` that have messages, open ones first, then by
 * their last message (or assignment) newest first. A job whose customer
 * cannot be messaged is left out. `unreadCount` is the sum over all of them.
 */
export const ChatListQuery = ListQuery;
export type ChatListQuery = z.infer<typeof ChatListQuery>;
export const ChatList = listOf(ChatSummary).extend({
  unreadCount: z.number().int(),
});
export type ChatList = z.infer<typeof ChatList>;

/** GET /jobs/{id}/chat/messages: newest first, with the chat. */
export const ChatMessagesQuery = ListQuery;
export type ChatMessagesQuery = z.infer<typeof ChatMessagesQuery>;
export const ChatMessagePage = listOf(ChatMessage).extend({
  chat: ChatSummary,
});
export type ChatMessagePage = z.infer<typeof ChatMessagePage>;

/** POST /jobs/{id}/chat/messages, with an `Idempotency-Key`. */
export const SendChatMessageRequest = z.object({
  body: z.string().min(1).max(CHAT_MESSAGE_MAX_LENGTH),
});
export type SendChatMessageRequest = z.infer<typeof SendChatMessageRequest>;

export const ChatSendResult = z.object({
  chat: ChatSummary,
  message: ChatMessage,
});
export type ChatSendResult = z.infer<typeof ChatSendResult>;

/** POST /jobs/{id}/chat/read: what is still unread over all the rider's chats. */
export const ChatReadResult = z.object({
  unreadCount: z.number().int(),
});
export type ChatReadResult = z.infer<typeof ChatReadResult>;
