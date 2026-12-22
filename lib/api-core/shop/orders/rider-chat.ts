import {
  RIDER_CHAT_REASONS,
  RiderChatList,
  RiderChatListQuery,
  RiderChatMessagePage,
  RiderChatMessagesQuery,
  RiderChatReadResult,
  RiderChatSendResult,
  SendRiderChatMessageRequest,
} from "@/contracts/mobile/shop/v1/rider-chat";
import { defineRoute } from "@/lib/api-core/registry";
import {
  customerChatList,
  customerChatListVersion,
  customerChatMessages,
  customerChatVersion,
  markCustomerChatRead,
  sendCustomerChatMessage,
} from "@/lib/delivery/chat";

const reasons = { values: RIDER_CHAT_REASONS };

/**
 * GET /rider-chats: the shopper's chats with riders over all their orders, the
 * ones with something said, newest message first, with the unread total. For
 * the Messages screen beside GET /chat/conversations. An unchanged list
 * answers 304.
 */
export const riderChatListRoute = defineRoute({
  id: "riderChats.list",
  method: "GET",
  path: "/rider-chats",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "orders:rider-chat", preset: "browse" },
  input: RiderChatListQuery,
  output: RiderChatList,
  validator: async ({ session, input }) => [
    await customerChatListVersion(session.user.id),
    input.cursor ?? "",
    input.limit ?? "",
  ],
  handler: async ({ session, input }) => customerChatList(session.user.id, { cursor: input.cursor, limit: input.limit }),
});

/**
 * GET /orders/{id}/rider-chats/{jobId}/messages: the chat with the rider who
 * delivers the shopper's own order, newest message first; a closed chat stays
 * readable. Opening it does not mark it read. An unchanged chat answers 304; a
 * request that would be refused (somebody else's order, no chat) has no
 * version, so its handler runs and answers 404.
 */
export const orderRiderChatMessagesRoute = defineRoute({
  id: "orders.riderChats.messages.list",
  method: "GET",
  path: "/orders/{id}/rider-chats/{jobId}/messages",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "orders:rider-chat", preset: "browse" },
  reasons,
  input: RiderChatMessagesQuery,
  output: RiderChatMessagePage,
  validator: async ({ session, params, input }) => [
    await customerChatVersion(session.user.id, params.id, params.jobId),
    input.cursor ?? "",
    input.limit ?? "",
  ],
  handler: async ({ session, params, input }) =>
    customerChatMessages(session.user.id, params.id, params.jobId, { cursor: input.cursor, limit: input.limit }),
});

/**
 * POST /orders/{id}/rider-chats/{jobId}/messages: the shopper writes to the
 * rider. The body's `clientMessageId` is the message's id: a retry answers the
 * message already sent. 100 messages per 15 minutes. The rider's push goes out
 * after the answer.
 */
export const orderRiderChatSendRoute = defineRoute({
  id: "orders.riderChats.messages.send",
  method: "POST",
  path: "/orders/{id}/rider-chats/{jobId}/messages",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "orders:rider-chat:send", preset: "lenient" },
  demo: "block-mutations",
  reasons,
  input: SendRiderChatMessageRequest,
  output: RiderChatSendResult,
  handler: async ({ session, params, input, defer }) =>
    sendCustomerChatMessage(
      session.user.id,
      params.id,
      params.jobId,
      { message: input.message, clientMessageId: input.clientMessageId },
      { defer },
    ),
});

/** POST /orders/{id}/rider-chats/{jobId}/read: the shopper has read the rider's messages. */
export const orderRiderChatReadRoute = defineRoute({
  id: "orders.riderChats.read",
  method: "POST",
  path: "/orders/{id}/rider-chats/{jobId}/read",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "orders:rider-chat:read", preset: "lenient" },
  demo: "block-mutations",
  reasons,
  output: RiderChatReadResult,
  handler: async ({ session, params }) => markCustomerChatRead(session.user.id, params.id, params.jobId),
});
