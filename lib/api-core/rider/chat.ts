import {
  CHAT_REASONS,
  ChatList,
  ChatListQuery,
  ChatMessagePage,
  ChatMessagesQuery,
  ChatReadResult,
  ChatSendResult,
  SendChatMessageRequest,
} from "@/contracts/mobile/rider/v1/chat";
import { defineRoute } from "@/lib/api-core/registry";
import {
  markRiderChatRead,
  riderChatList,
  riderChatListVersion,
  riderChatMessages,
  riderChatVersion,
  sendRiderChatMessage,
} from "@/lib/delivery/chat";
import { requireActiveRider } from "@/lib/delivery/rider-authz";

const reasons = { values: CHAT_REASONS };

/**
 * A validator answers for a rider the handler would serve; anyone else (no
 * rider profile, access switched off) has no version, so the handler runs and
 * refuses as it does everywhere else.
 */
async function activeRiderId(session: Parameters<typeof requireActiveRider>[0]): Promise<string | null> {
  try {
    return (await requireActiveRider(session)).userId;
  } catch {
    return null;
  }
}

/**
 * GET /chats: the chats of the rider's jobs, open first, with the unread total
 * for the Chat tab's badge. Asked again on a push, on focus and on returning
 * to the foreground; an unchanged list answers 304.
 */
export const riderChatListRoute = defineRoute({
  id: "chats.list",
  method: "GET",
  path: "/chats",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:chat:list", preset: "lenient" },
  demo: "default",
  input: ChatListQuery,
  output: ChatList,
  validator: async ({ session, input }) => {
    const riderId = await activeRiderId(session);
    if (!riderId) return null;
    return [await riderChatListVersion(riderId), input.cursor ?? "", input.limit ?? ""];
  },
  handler: async ({ session, input }) => {
    const rider = await requireActiveRider(session);
    return riderChatList(rider.userId, { cursor: input.cursor, limit: input.limit });
  },
});

/**
 * GET /jobs/{id}/chat/messages: the chat with the customer, newest message
 * first. Opening it does not mark it read. An unchanged chat answers 304; a
 * request that would be refused has no version, so its handler runs.
 */
export const riderChatMessagesRoute = defineRoute({
  id: "jobs.chat.messages.list",
  method: "GET",
  path: "/jobs/{id}/chat/messages",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:chat:messages", preset: "lenient" },
  demo: "default",
  reasons,
  input: ChatMessagesQuery,
  output: ChatMessagePage,
  validator: async ({ session, params, input }) => {
    const riderId = await activeRiderId(session);
    if (!riderId) return null;
    return [await riderChatVersion(riderId, params.id), input.cursor ?? "", input.limit ?? ""];
  },
  handler: async ({ session, params, input }) => {
    const rider = await requireActiveRider(session);
    return riderChatMessages(rider.userId, params.id, { cursor: input.cursor, limit: input.limit });
  },
});

/**
 * POST /jobs/{id}/chat/messages: the rider writes to the customer. The
 * `Idempotency-Key` is the message's id: a retry answers the message already
 * sent. 100 messages per 15 minutes. The customer's push goes out after the answer.
 */
export const riderChatSendRoute = defineRoute({
  id: "jobs.chat.messages.send",
  method: "POST",
  path: "/jobs/{id}/chat/messages",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:chat:send", preset: "lenient" },
  demo: "block-mutations",
  idempotency: "required",
  reasons,
  input: SendChatMessageRequest,
  output: ChatSendResult,
  handler: async ({ session, params, input, client, defer }) => {
    const rider = await requireActiveRider(session);
    return sendRiderChatMessage(
      rider.userId,
      params.id,
      { body: input.body, clientMessageId: client.idempotencyKey },
      { defer },
    );
  },
});

/** POST /jobs/{id}/chat/read: the rider has read the customer's messages. */
export const riderChatReadRoute = defineRoute({
  id: "jobs.chat.read",
  method: "POST",
  path: "/jobs/{id}/chat/read",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:chat:read", preset: "lenient" },
  demo: "block-mutations",
  idempotency: "required",
  reasons,
  output: ChatReadResult,
  handler: async ({ session, params }) => {
    const rider = await requireActiveRider(session);
    return markRiderChatRead(rider.userId, params.id);
  },
});
