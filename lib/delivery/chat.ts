import { createHash } from "node:crypto";
import {
  CHAT_MESSAGE_MAX_LENGTH,
  RIDER_CHAT_HISTORY_HOURS,
  type ChatList,
  type ChatMessage,
  type ChatMessagePage,
  type ChatReadResult,
  type ChatSendResult,
  type ChatSummary,
} from "@/contracts/mobile/rider/v1/chat";
import { LIST_DEFAULT_LIMIT, LIST_MAX_LIMIT } from "@/contracts/mobile/rider/v1/common";
import type { JobChat } from "@/contracts/mobile/rider/v1/jobs";
import type {
  RiderChat,
  RiderChatList,
  RiderChatMessage,
  RiderChatMessagePage,
  RiderChatReadResult,
  RiderChatSendResult,
} from "@/contracts/mobile/shop/v1/rider-chat";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { isValidObjectId } from "@/lib/api/validate";
import { afterTimeCursor, encodeTimeCursor, readTimeCursor } from "@/lib/api-core/shop/time-cursor";
import { connectDB } from "@/lib/db";
import { DELIVERY_CHAT_SIDE, DeliveryChat, type DeliveryChatSide, type IDeliveryChat } from "@/models/delivery-chat.model";
import { DeliveryChatMessage, type IDeliveryChatMessage } from "@/models/delivery-chat-message.model";
import { DeliveryJob } from "@/models/delivery-job.model";
import { Order } from "@/models/order.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { Vendor } from "@/models/vendor.model";
import {
  CHAT_JOB_FIELDS,
  CHAT_OPEN_JOB_STATUSES,
  CHAT_ORDER_FIELDS,
  chatStateOf,
  loadChatOrder,
  recordChatState,
  stateOfChat,
  type ChatJobRow,
  type ChatOrderRow,
  type ChatState,
} from "./chat-state";
import {
  firstNameOf,
  markChatNoticeRead,
  notifyCustomerOfRiderMessage,
  notifyRiderOfCustomerMessage,
} from "./chat-notify";
import { consignmentCancelled } from "./cancellation";

/**
 * The chat between a store rider and the customer of a job they deliver (the
 * Rider chat run; contracts/mobile/rider/v1/chat.ts and
 * contracts/mobile/shop/v1/rider-chat.ts are the spec). Routes call this
 * module and nothing else; the models are delivery-chat(-message).model.ts.
 *
 * - One chat per (job, rider), made the first time either side reads or
 *   writes it. Open or closed is worked out from the job at every read and
 *   send (chat-state.ts), never trusted from the chat row.
 * - Available only when the order has a registered customer; a guest's order
 *   has no chat (`GUEST_ORDER`).
 * - The store can switch it off (Settings → Delivery → `riderChat`, on by
 *   default): no `Job.chat`, an empty list, and every other call answers 409
 *   `CHAT_CLOSED`. The admin transcript is read anyway.
 * - Refusals are `ConflictError`s with a `reason` (`CHAT_CLOSED`,
 *   `CHAT_UNAVAILABLE`); a chat that is not the caller's, or that the rider
 *   may no longer read, is a `NotFoundError`.
 * - Reads that poll have a cheap version (`riderChatVersion`, …) for the
 *   route's ETag validator.
 */

const HOUR_MS = 60 * 60 * 1000;
const PREVIEW_STORED = 200;
const OPEN_JOB_LIMIT = 100;
const CHAT_ROW_LIMIT = 200;
const TRANSCRIPT_MESSAGE_LIMIT = 500;

type ChatRow = IDeliveryChat;
type MessageRow = IDeliveryChatMessage;
type Defer = (task: () => Promise<unknown> | unknown) => void;

/** What a call may be given to run side work (notifications) after the answer: the route's `defer`. */
export interface ChatSendOptions {
  defer?: Defer;
}

const iso = (value: unknown): string => new Date(value as string | number | Date).toISOString();
const sameId = (a: unknown, b: unknown) => a != null && b != null && String(a) === String(b);

// ---------------------------------------------------------------------------
// Switch, refusals, text

/** The store has rider chat on (Settings → Delivery); absent reads as on. */
export async function isRiderChatOn(): Promise<boolean> {
  const settings = await getSettings();
  return settings.delivery?.riderChat !== false;
}

const chatClosed = (closedReason?: string) =>
  new ConflictError("This chat is closed.", { reason: "CHAT_CLOSED", ...(closedReason ? { closedReason } : {}) });

const chatUnavailable = () =>
  new ConflictError("This customer cannot be messaged: they ordered without an account.", {
    reason: "CHAT_UNAVAILABLE",
    unavailableReason: "GUEST_ORDER",
  });

const chatNotFound = () => new NotFoundError("Chat");

async function assertChatOn(): Promise<void> {
  if (!(await isRiderChatOn())) throw chatClosed();
}

/**
 * A message as it is stored: line breaks unified, control characters
 * stripped, trimmed; blank or past `CHAT_MESSAGE_MAX_LENGTH` is refused
 * (the same cleaning as the store inbox's `normalizeConversationText`).
 */
export function normalizeChatText(value: string): string {
  const normalized = value
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  if (!normalized) throw new ValidationError("Message is required");
  if (normalized.length > CHAT_MESSAGE_MAX_LENGTH) {
    throw new ValidationError(`Message cannot exceed ${CHAT_MESSAGE_MAX_LENGTH} characters`);
  }
  return normalized;
}

const isDuplicateKey = (error: unknown) => (error as { code?: number } | null)?.code === 11000;

// ---------------------------------------------------------------------------
// Rows

interface Customer {
  id: string;
  name?: string;
}

/** The order's customer when they have an account (a guest's `customerId` is their cart, not a user). */
async function registeredCustomer(order: ChatOrderRow | null): Promise<Customer | null> {
  if (!order?.customerId) return null;
  const user = await User.findById(order.customerId).select("name").lean<{ name?: string } | null>();
  return user ? { id: String(order.customerId), name: user.name } : null;
}

/** The customer's name as the job shows it: the shipping address's, else the account's. */
function customerNameOf(order: ChatOrderRow | null, customer: Customer | null): string {
  const address = order?.shippingAddress;
  return (
    address?.fullName?.trim() ||
    [address?.firstName, address?.lastName].filter(Boolean).join(" ").trim() ||
    customer?.name?.trim() ||
    ""
  );
}

async function ensureChat(job: ChatJobRow, riderId: unknown, customerId: string): Promise<ChatRow> {
  const filter = { jobId: job._id, riderId };
  const insert = {
    orderId: job.orderId,
    ...(job.vendorId ? { vendorId: job.vendorId } : {}),
    customerId,
    unreadForRider: 0,
    unreadForCustomer: 0,
    revision: 0,
  };
  try {
    const chat = await DeliveryChat.findOneAndUpdate(filter, { $setOnInsert: insert }, { upsert: true, new: true }).lean<ChatRow | null>();
    if (chat) return chat;
  } catch (error) {
    if (isDuplicateKey(error)) {
      const existing = await DeliveryChat.findOne(filter).lean<ChatRow | null>();
      if (existing) return existing;
    }
    throw error;
  }
  const made = await DeliveryChat.findOne(filter).lean<ChatRow | null>();
  if (!made) throw new Error("The rider chat could not be made.");
  return made;
}

/** The rider's chats stay readable to them this long after closing. */
const riderWindowOpen = (state: ChatState, now: Date) =>
  state.open || !state.closedAt || state.closedAt.getTime() + RIDER_CHAT_HISTORY_HOURS * HOUR_MS >= now.getTime();

function jobChatOf(chat: ChatRow | null, state: ChatState): JobChat {
  return {
    available: true,
    canSend: state.open,
    ...(state.open ? {} : { closedReason: state.closedReason, closedAt: state.closedAt ? iso(state.closedAt) : undefined }),
    unreadCount: chat?.unreadForRider ?? 0,
    ...(chat?.customerReadAt ? { peerReadAt: iso(chat.customerReadAt) } : {}),
    ...(chat?.lastMessageAt ? { lastMessageAt: iso(chat.lastMessageAt) } : {}),
  };
}

function summaryOf(chat: ChatRow | null, state: ChatState, job: ChatJobRow, customerName: string): ChatSummary {
  return {
    ...jobChatOf(chat, state),
    jobId: String(job._id),
    ...(job.orderNumber ? { orderNumber: job.orderNumber } : {}),
    jobStatus: job.status,
    customerName,
    ...(chat?.lastMessage
      ? {
          lastMessage: {
            body: chat.lastMessage.body,
            fromMe: chat.lastMessage.from === DELIVERY_CHAT_SIDE.RIDER,
            at: iso(chat.lastMessage.at),
          },
        }
      : {}),
  };
}

const riderMessageOf = (row: MessageRow): ChatMessage => ({
  id: String(row._id),
  fromMe: row.from === DELIVERY_CHAT_SIDE.RIDER,
  body: row.body,
  createdAt: iso(row.createdAt),
});

const customerMessageOf = (row: MessageRow): RiderChatMessage => ({
  id: String(row._id),
  fromMe: row.from === DELIVERY_CHAT_SIDE.CUSTOMER,
  body: row.body,
  // The customer's own key only: the rider's is theirs.
  ...(row.from === DELIVERY_CHAT_SIDE.CUSTOMER && row.clientMessageId ? { clientMessageId: row.clientMessageId } : {}),
  createdAt: iso(row.createdAt),
});

async function messagePage(chatId: unknown, query: { cursor?: string; limit?: number }) {
  const limit = Math.min(Math.max(query.limit ?? LIST_DEFAULT_LIMIT, 1), LIST_MAX_LIMIT);
  const rows = await DeliveryChatMessage.find({ chatId, ...(query.cursor ? afterTimeCursor(query.cursor) : {}) })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean<MessageRow[]>();
  const page = rows.slice(0, limit);
  return { page, nextCursor: rows.length > limit ? encodeTimeCursor(page[page.length - 1]!) : null };
}

/**
 * Stores a message and moves the chat on: the sender's side is read up to it
 * (writing is reading), the other side has one more unread. A retry carrying
 * a key already stored answers the stored message and changes nothing.
 */
async function appendMessage(params: {
  chat: ChatRow;
  from: DeliveryChatSide;
  senderId: unknown;
  body: string;
  clientMessageId?: string;
  now: Date;
}): Promise<{ message: MessageRow; chat: ChatRow; duplicate: boolean }> {
  const { chat, from, now } = params;
  const sameMessage = params.clientMessageId
    ? { chatId: chat._id, from, clientMessageId: params.clientMessageId }
    : undefined;
  const found = async () => (sameMessage ? DeliveryChatMessage.findOne(sameMessage).lean<MessageRow | null>() : null);

  const duplicate = await found();
  if (duplicate) return { message: duplicate, chat, duplicate: true };

  let message: MessageRow;
  try {
    const created = await DeliveryChatMessage.create({
      chatId: chat._id,
      jobId: chat.jobId,
      from,
      senderId: params.senderId,
      body: params.body,
      ...(params.clientMessageId ? { clientMessageId: params.clientMessageId } : {}),
      createdAt: now,
    });
    message = created.toObject() as MessageRow;
  } catch (error) {
    const existing = isDuplicateKey(error) ? await found() : null;
    if (!existing) throw error;
    return { message: existing, chat, duplicate: true };
  }

  const fromRider = from === DELIVERY_CHAT_SIDE.RIDER;
  const next = await DeliveryChat.findOneAndUpdate(
    { _id: chat._id },
    {
      $inc: { [fromRider ? "unreadForCustomer" : "unreadForRider"]: 1, revision: 1 },
      $set: {
        lastMessageAt: now,
        lastMessage: { body: params.body.slice(0, PREVIEW_STORED), from, at: now },
        [fromRider ? "unreadForRider" : "unreadForCustomer"]: 0,
        [fromRider ? "riderReadAt" : "customerReadAt"]: now,
      },
    },
    { new: true },
  ).lean<ChatRow | null>();
  return { message, chat: next ?? chat, duplicate: false };
}

// ---------------------------------------------------------------------------
// The rider's side

interface RiderChatContext {
  chat: ChatRow | null;
  state: ChatState;
  job: ChatJobRow;
  order: ChatOrderRow | null;
  customer: Customer;
}

/**
 * The rider's chat on a job, or the refusal: 404 when the job is not theirs
 * (nor ever was) or the chat closed more than `RIDER_CHAT_HISTORY_HOURS` ago,
 * or closed without a chat ever being made; 409 `CHAT_UNAVAILABLE` for a guest
 * order. `create` makes the chat of an open job when it is not there yet
 * (a read that is only a version check does not).
 */
async function openRiderChat(riderId: string, jobId: string, options: { create: boolean; record?: boolean }): Promise<RiderChatContext> {
  if (!isValidObjectId(jobId)) throw chatNotFound();
  await connectDB();
  const job = await DeliveryJob.findById(jobId).select(CHAT_JOB_FIELDS).lean<ChatJobRow | null>();
  if (!job) throw chatNotFound();
  let chat = await DeliveryChat.findOne({ jobId: job._id, riderId }).lean<ChatRow | null>();
  if (!chat && !sameId(job.riderId, riderId)) throw chatNotFound();

  const order = await loadChatOrder(job.orderId);
  const customer = await registeredCustomer(order);
  if (!customer) throw chatUnavailable();

  let state: ChatState;
  if (chat) {
    state = stateOfChat(chat, job, order);
  } else {
    state = chatStateOf(job, riderId, { orderCancelled: consignmentCancelled(order, job.subOrderId), order });
    // Closed and never used: there is nothing to read.
    if (!state.open) throw chatNotFound();
    if (options.create) chat = await ensureChat(job, riderId, customer.id);
  }
  if (chat && options.record !== false) ({ chat, state } = await recordChatState(chat, state));
  if (!riderWindowOpen(state, new Date())) throw chatNotFound();
  return { chat, state, job, order, customer };
}

/**
 * The job's chat as the rider's job view carries it (`Job.chat`), or nothing:
 * the store has chat off, the job is not the rider's, or its chat closed with
 * nothing said or more than `RIDER_CHAT_HISTORY_HOURS` ago. An open job whose
 * customer ordered without an account says so (`GUEST_ORDER`). Read-only; the
 * order and the setting may be passed when the caller has them.
 */
export async function riderJobChat(
  job: ChatJobRow,
  options: { order?: ChatOrderRow | null; enabled?: boolean } = {},
): Promise<JobChat | undefined> {
  if (!(options.enabled ?? (await isRiderChatOn()))) return undefined;
  if (!job.riderId) return undefined;
  const order = options.order !== undefined ? options.order : await loadChatOrder(job.orderId);
  const customer = await registeredCustomer(order);
  const chat = await DeliveryChat.findOne({ jobId: job._id, riderId: job.riderId }).lean<ChatRow | null>();
  let state = chat
    ? stateOfChat(chat, job, order)
    : chatStateOf(job, job.riderId, { orderCancelled: consignmentCancelled(order, job.subOrderId), order });
  if (state.open) {
    if (!customer) return { available: false, unavailableReason: "GUEST_ORDER", canSend: false, unreadCount: 0 };
    return jobChatOf(chat, state);
  }
  if (!customer || !chat?.lastMessageAt) return undefined;
  if (chat.closedAt && chat.closedReason === state.closedReason) state = { ...state, closedAt: new Date(chat.closedAt) };
  if (!riderWindowOpen(state, new Date())) return undefined;
  return jobChatOf(chat, state);
}

interface ListItem {
  chat: ChatRow | null;
  state: ChatState;
  job: ChatJobRow;
  customerName: string;
  /** When it last moved: its last message, else when the rider was given the job. */
  at: Date;
}

/**
 * Every chat the rider's list shows, in its order: open ones first, then by
 * their last message (or assignment) newest first. Open jobs with a
 * registered customer are there before a chat is made; closed chats only
 * within `RIDER_CHAT_HISTORY_HOURS` of closing and with something said.
 */
async function collectRiderChats(riderId: string, now: Date): Promise<ListItem[]> {
  await connectDB();
  const cutoff = new Date(now.getTime() - RIDER_CHAT_HISTORY_HOURS * HOUR_MS);
  const openJobs = await DeliveryJob.find({ riderId, status: { $in: CHAT_OPEN_JOB_STATUSES } })
    .select(CHAT_JOB_FIELDS)
    .sort({ assignedAt: -1 })
    .limit(OPEN_JOB_LIMIT)
    .lean<ChatJobRow[]>();
  const chats = await DeliveryChat.find({
    riderId,
    $or: [
      { jobId: { $in: openJobs.map((job) => job._id) } },
      // Said something and not yet seen closed: it may have closed since, and is dated now.
      { lastMessageAt: { $exists: true }, closedAt: { $exists: false } },
      { closedAt: { $gt: cutoff } },
    ],
  })
    .sort({ lastMessageAt: -1 })
    .limit(CHAT_ROW_LIMIT)
    .lean<ChatRow[]>();

  const jobs = new Map<string, ChatJobRow>(openJobs.map((job) => [String(job._id), job]));
  const missing = chats.map((chat) => String(chat.jobId)).filter((id) => !jobs.has(id));
  if (missing.length) {
    for (const job of await DeliveryJob.find({ _id: { $in: missing } }).select(CHAT_JOB_FIELDS).lean<ChatJobRow[]>()) {
      jobs.set(String(job._id), job);
    }
  }
  const orderIds = [...new Set([...jobs.values()].map((job) => String(job.orderId)))];
  const orders = new Map<string, ChatOrderRow>(
    (await Order.find({ _id: { $in: orderIds } }).select(CHAT_ORDER_FIELDS).lean<ChatOrderRow[]>()).map((order) => [String(order._id), order]),
  );
  const chatted = new Set(chats.map((chat) => String(chat.jobId)));
  const customerIds = [
    ...new Set([
      ...chats.map((chat) => String(chat.customerId)),
      ...openJobs.filter((job) => !chatted.has(String(job._id))).map((job) => String(orders.get(String(job.orderId))?.customerId ?? "")).filter(Boolean),
    ]),
  ];
  const users = new Map(
    (await User.find({ _id: { $in: customerIds } }).select("name").lean<Array<{ _id: unknown; name?: string }>>()).map((user) => [String(user._id), user]),
  );

  const items: ListItem[] = [];
  for (const row of chats) {
    const job = jobs.get(String(row.jobId));
    if (!job) continue;
    const order = orders.get(String(job.orderId)) ?? null;
    const { chat, state } = await recordChatState(row, stateOfChat(row, job, order));
    if (!state.open && !(chat.lastMessageAt && riderWindowOpen(state, now))) continue;
    const user = users.get(String(chat.customerId));
    items.push({
      chat,
      state,
      job,
      customerName: customerNameOf(order, user ? { id: String(chat.customerId), name: user.name } : null),
      at: new Date(chat.lastMessageAt ?? job.assignedAt ?? job.createdAt),
    });
  }
  for (const job of openJobs) {
    if (chatted.has(String(job._id))) continue;
    const order = orders.get(String(job.orderId)) ?? null;
    const user = order?.customerId ? users.get(String(order.customerId)) : undefined;
    if (!user) continue;
    const state = chatStateOf(job, riderId, { orderCancelled: consignmentCancelled(order, job.subOrderId), order });
    if (!state.open) continue;
    items.push({
      chat: null,
      state,
      job,
      customerName: customerNameOf(order, { id: String(user._id), name: user.name }),
      at: new Date(job.assignedAt ?? job.createdAt),
    });
  }
  return items.sort(compareItems);
}

function compareItems(a: ListItem, b: ListItem): number {
  if (a.state.open !== b.state.open) return a.state.open ? -1 : 1;
  const byTime = b.at.getTime() - a.at.getTime();
  if (byTime) return byTime;
  return String(b.job._id).localeCompare(String(a.job._id));
}

const positionOf = (item: ListItem) => `${item.state.open ? 1 : 0}:${item.at.getTime()}:${String(item.job._id)}`;

function afterPosition(items: ListItem[], cursor: string | undefined): ListItem[] {
  if (!cursor) return items;
  let key: string;
  try {
    key = Buffer.from(cursor, "base64url").toString("utf8");
  } catch {
    key = "";
  }
  const [open, time, id] = key.split(":");
  if (!/^[01]$/.test(open ?? "") || !/^\d+$/.test(time ?? "") || !isValidObjectId(id ?? "")) {
    throw new ValidationError({ cursor: ["Send back the nextCursor of the previous page."] });
  }
  const position = { state: { open: open === "1" }, at: new Date(Number(time)), job: { _id: id } } as unknown as ListItem;
  return items.filter((item) => compareItems(position, item) < 0);
}

/**
 * GET /chats: the rider's chats and what is unread over all of them (not just
 * this page). Empty while the store has chat off.
 */
export async function riderChatList(riderId: string, query: { cursor?: string; limit?: number } = {}): Promise<ChatList> {
  if (!(await isRiderChatOn())) return { items: [], nextCursor: null, unreadCount: 0 };
  const limit = Math.min(Math.max(query.limit ?? LIST_DEFAULT_LIMIT, 1), LIST_MAX_LIMIT);
  const all = await collectRiderChats(riderId, new Date());
  const unreadCount = all.reduce((sum, item) => sum + (item.chat?.unreadForRider ?? 0), 0);
  const rest = afterPosition(all, query.cursor);
  const page = rest.slice(0, limit);
  return {
    items: page.map((item) => summaryOf(item.chat, item.state, item.job, item.customerName)),
    nextCursor: rest.length > limit ? Buffer.from(positionOf(page[page.length - 1]!)).toString("base64url") : null,
    unreadCount,
  };
}

/** The rider's unread count over their chats: the Chat tab's badge. */
export async function riderChatUnreadCount(riderId: string): Promise<number> {
  if (!(await isRiderChatOn())) return 0;
  const all = await collectRiderChats(riderId, new Date());
  return all.reduce((sum, item) => sum + (item.chat?.unreadForRider ?? 0), 0);
}

/** The ETag basis of GET /chats: changes whenever the list's body would. */
export async function riderChatListVersion(riderId: string): Promise<string> {
  if (!(await isRiderChatOn())) return "off";
  const all = await collectRiderChats(riderId, new Date());
  const basis = all.map((item) => [
    String(item.job._id),
    item.state.open,
    item.state.closedReason,
    item.chat?.unreadForRider ?? 0,
    item.chat?.revision ?? 0,
    item.customerName,
    item.job.status,
  ]);
  return createHash("sha1").update(JSON.stringify(basis)).digest("base64url");
}

/**
 * GET /jobs/{id}/chat/messages: newest first, with the chat. Makes the chat
 * if the job is open and has none yet. Opening does not mark it read.
 */
export async function riderChatMessages(
  riderId: string,
  jobId: string,
  query: { cursor?: string; limit?: number } = {},
): Promise<ChatMessagePage> {
  await assertChatOn();
  const { chat, state, job, order, customer } = await openRiderChat(riderId, jobId, { create: true });
  const { page, nextCursor } = await messagePage(chat!._id, query);
  return {
    items: page.map(riderMessageOf),
    nextCursor,
    chat: summaryOf(chat, state, job, customerNameOf(order, customer)),
  };
}

/**
 * POST /jobs/{id}/chat/messages: the rider writes to the customer. `clientMessageId`
 * is the request's `Idempotency-Key`: a retry answers the message already
 * sent, even if the chat has closed since. Refused with `CHAT_CLOSED` once the
 * chat is closed, `CHAT_UNAVAILABLE` for a guest order. The customer is
 * notified (never the sender); pass the route's `defer` to do it after the answer.
 */
export async function sendRiderChatMessage(
  riderId: string,
  jobId: string,
  input: { body: string; clientMessageId?: string },
  options: ChatSendOptions = {},
): Promise<ChatSendResult> {
  await assertChatOn();
  const context = await openRiderChat(riderId, jobId, { create: true });
  const body = normalizeChatText(input.body);
  const clientMessageId = input.clientMessageId?.trim() || undefined;
  const { state, job, order, customer } = context;

  if (clientMessageId) {
    const stored = await DeliveryChatMessage.findOne({ chatId: context.chat!._id, from: DELIVERY_CHAT_SIDE.RIDER, clientMessageId }).lean<MessageRow | null>();
    if (stored) {
      const chat = (await DeliveryChat.findById(context.chat!._id).lean<ChatRow | null>()) ?? context.chat!;
      return { chat: summaryOf(chat, state, job, customerNameOf(order, customer)), message: riderMessageOf(stored) };
    }
  }
  if (!state.open) throw chatClosed(state.closedReason);

  const sent = await appendMessage({
    chat: context.chat!,
    from: DELIVERY_CHAT_SIDE.RIDER,
    senderId: riderId,
    body,
    clientMessageId,
    now: new Date(),
  });
  if (!sent.duplicate) {
    const notify = async () => {
      const rider = await User.findById(riderId).select("name").lean<{ name?: string } | null>();
      await notifyCustomerOfRiderMessage({
        chatId: sent.chat._id,
        jobId: job._id,
        orderId: job.orderId,
        customerId: customer.id,
        riderName: rider?.name,
        body,
      });
    };
    if (options.defer) options.defer(notify);
    else await notify();
  }
  return { chat: summaryOf(sent.chat, state, job, customerNameOf(order, customer)), message: riderMessageOf(sent.message) };
}

/**
 * POST /jobs/{id}/chat/read: the rider has read the customer's messages. Returns
 * what is still unread over all their chats.
 */
export async function markRiderChatRead(riderId: string, jobId: string): Promise<ChatReadResult> {
  await assertChatOn();
  const { chat } = await openRiderChat(riderId, jobId, { create: false });
  if (chat && chat.unreadForRider > 0) {
    await DeliveryChat.updateOne(
      { _id: chat._id, unreadForRider: { $gt: 0 } },
      { $set: { unreadForRider: 0, riderReadAt: new Date() }, $inc: { revision: 1 } },
    );
    await markChatNoticeRead(riderId, chat._id);
  }
  return { unreadCount: await riderChatUnreadCount(riderId) };
}

/**
 * The ETag basis of GET /jobs/{id}/chat/messages: changes with every message,
 * read and closing, without reading the messages. A call that would be
 * refused answers a version no client holds, so the route's handler runs.
 */
export async function riderChatVersion(riderId: string, jobId: string): Promise<string> {
  try {
    if (!(await isRiderChatOn())) return "off";
    const { chat, state, job } = await openRiderChat(riderId, jobId, { create: false, record: false });
    return [
      chat ? String(chat._id) : "-",
      chat?.revision ?? 0,
      state.open ? "open" : state.closedReason,
      job.status,
      String(job.riderId ?? ""),
    ].join(":");
  } catch {
    return `refused:${Date.now()}`;
  }
}

// ---------------------------------------------------------------------------
// The customer's side

interface CustomerChatContext {
  chat: ChatRow;
  state: ChatState;
  job: ChatJobRow;
  order: ChatOrderRow;
}

async function loadCustomerOrder(customerId: string, orderId: string): Promise<ChatOrderRow> {
  if (!isValidObjectId(orderId)) throw new NotFoundError("Order");
  await connectDB();
  const order = await loadChatOrder(orderId);
  if (!order || !sameId(order.customerId, customerId)) throw new NotFoundError("Order");
  return order;
}

/**
 * The chat the customer sees for a consignment: the one with the job's rider;
 * once the job is no one's, the latest. Made if the job is open with a rider
 * and `create` is set.
 */
async function chatForCustomer(
  customerId: string,
  job: ChatJobRow,
  order: ChatOrderRow,
  create: boolean,
): Promise<{ chat: ChatRow; state: ChatState } | null> {
  const rows = await DeliveryChat.find({ jobId: job._id }).lean<ChatRow[]>();
  let chat = rows.find((row) => sameId(row.riderId, job.riderId));
  if (!chat && job.riderId && create) {
    const state = chatStateOf(job, job.riderId, { orderCancelled: consignmentCancelled(order, job.subOrderId), order });
    if (state.open) chat = await ensureChat(job, job.riderId, customerId);
  }
  chat ??= [...rows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
  if (!chat) return null;
  return recordChatState(chat, stateOfChat(chat, job, order));
}

async function openCustomerChat(customerId: string, orderId: string, jobId: string, create: boolean): Promise<CustomerChatContext> {
  if (!isValidObjectId(jobId)) throw chatNotFound();
  const order = await loadCustomerOrder(customerId, orderId);
  const job = await DeliveryJob.findOne({ _id: jobId, orderId }).select(CHAT_JOB_FIELDS).lean<ChatJobRow | null>();
  if (!job) throw chatNotFound();
  const found = await chatForCustomer(customerId, job, order, create);
  if (!found) throw chatNotFound();
  return { ...found, job, order };
}

async function riderFirstNames(chats: ChatRow[]): Promise<Map<string, string>> {
  const users = await User.find({ _id: { $in: [...new Set(chats.map((chat) => String(chat.riderId)))] } })
    .select("name")
    .lean<Array<{ _id: unknown; name?: string }>>();
  return new Map(users.map((user) => [String(user._id), firstNameOf(user.name)]));
}

function riderChatOf(chat: ChatRow, state: ChatState, riderFirstName: string | undefined, vendorName?: string): RiderChat {
  return {
    jobId: String(chat.jobId),
    ...(riderFirstName ? { riderFirstName } : {}),
    ...(vendorName ? { vendorName } : {}),
    canSend: state.open,
    ...(state.open ? {} : { closedReason: state.closedReason, closedAt: state.closedAt ? iso(state.closedAt) : undefined }),
    unreadCount: chat.unreadForCustomer ?? 0,
    ...(chat.riderReadAt ? { peerReadAt: iso(chat.riderReadAt) } : {}),
    ...(chat.lastMessageAt ? { lastMessageAt: iso(chat.lastMessageAt) } : {}),
  };
}

/**
 * The order's rider chats for its customer (`OrderDetail.riderChats`): one per
 * consignment a rider has been given, open or closed, in the order the
 * consignments were made. A consignment whose rider never held it (or whose
 * chat nobody opened before it ended) has none. Makes the chat of an open
 * consignment. Empty while the store has chat off; 404 for an order that is
 * not the customer's.
 */
export async function riderChatsForOrder(customerId: string, orderId: string): Promise<RiderChat[]> {
  const order = await loadCustomerOrder(customerId, orderId);
  if (!(await isRiderChatOn())) return [];
  const jobs = await DeliveryJob.find({ orderId }).select(CHAT_JOB_FIELDS).sort({ createdAt: 1, _id: 1 }).lean<ChatJobRow[]>();
  const found: Array<{ chat: ChatRow; state: ChatState; job: ChatJobRow }> = [];
  for (const job of jobs) {
    const chat = await chatForCustomer(customerId, job, order, true);
    if (chat) found.push({ ...chat, job });
  }
  if (!found.length) return [];
  const names = await riderFirstNames(found.map((entry) => entry.chat));
  const several = (order.subOrders?.length ?? 0) > 1;
  const vendors = several ? await storeNames(found.map((entry) => entry.job.vendorId)) : new Map<string, string>();
  return found.map(({ chat, state, job }) =>
    riderChatOf(chat, state, names.get(String(chat.riderId)), several ? vendors.get(String(job.vendorId)) : undefined),
  );
}

/** The sellers' store names, by id: a rider chat names its seller on an order several sellers ship. */
async function storeNames(vendorIds: unknown[]): Promise<Map<string, string>> {
  const rows = await Vendor.find({ _id: { $in: [...new Set(vendorIds.filter(Boolean).map(String))] } })
    .select("storeName")
    .lean<Array<{ _id: unknown; storeName?: string }>>();
  return new Map(rows.filter((row) => row.storeName).map((row) => [String(row._id), row.storeName!]));
}

interface CustomerListItem {
  chat: ChatRow;
  state: ChatState;
  job: ChatJobRow;
  order: ChatOrderRow;
}

/**
 * The chats in the customer's list (GET /rider-chats): every one of theirs
 * with something said, open or closed, the latest message first. A chat whose
 * job another rider has since taken, and who has a chat of their own on it, is
 * left out: the order opens the new rider's chat for that job. `unreadOnly`
 * reads only those with something unread, for the badge.
 */
async function collectCustomerChats(customerId: string, options: { unreadOnly?: boolean } = {}): Promise<CustomerListItem[]> {
  await connectDB();
  const rows = await DeliveryChat.find({
    customerId,
    lastMessageAt: { $exists: true },
    ...(options.unreadOnly ? { unreadForCustomer: { $gt: 0 } } : {}),
  })
    .sort({ lastMessageAt: -1 })
    .limit(CHAT_ROW_LIMIT)
    .lean<ChatRow[]>();
  if (!rows.length) return [];

  const jobIds = [...new Set(rows.map((row) => String(row.jobId)))];
  const jobs = new Map<string, ChatJobRow>(
    (await DeliveryJob.find({ _id: { $in: jobIds } }).select(CHAT_JOB_FIELDS).lean<ChatJobRow[]>()).map((job) => [String(job._id), job]),
  );
  const taken = new Set(
    (await DeliveryChat.find({ jobId: { $in: jobIds } }).select("jobId riderId").lean<Array<Pick<ChatRow, "jobId" | "riderId">>>())
      .filter((row) => sameId(row.riderId, jobs.get(String(row.jobId))?.riderId))
      .map((row) => String(row.jobId)),
  );
  const orderIds = [...new Set([...jobs.values()].map((job) => String(job.orderId)))];
  const orders = new Map<string, ChatOrderRow>(
    (await Order.find({ _id: { $in: orderIds } }).select(CHAT_ORDER_FIELDS).lean<ChatOrderRow[]>()).map((order) => [String(order._id), order]),
  );

  const items: CustomerListItem[] = [];
  for (const row of rows) {
    const job = jobs.get(String(row.jobId));
    const order = job ? orders.get(String(job.orderId)) : undefined;
    if (!job || !order || !sameId(order.customerId, customerId)) continue;
    if (taken.has(String(job._id)) && !sameId(row.riderId, job.riderId)) continue;
    items.push({ ...(await recordChatState(row, stateOfChat(row, job, order))), job, order });
  }
  return items.sort(
    (a, b) =>
      new Date(b.chat.lastMessageAt!).getTime() - new Date(a.chat.lastMessageAt!).getTime() ||
      String(b.chat._id).localeCompare(String(a.chat._id)),
  );
}

const unreadOf = (items: CustomerListItem[]) => items.reduce((sum, item) => sum + (item.chat.unreadForCustomer ?? 0), 0);

/**
 * GET /rider-chats: a page of the customer's list, and what is unread over all
 * of it. Empty while the store has chat off.
 */
export async function customerChatList(customerId: string, query: { cursor?: string; limit?: number } = {}): Promise<RiderChatList> {
  if (!(await isRiderChatOn())) return { items: [], nextCursor: null, unreadCount: 0 };
  const limit = Math.min(Math.max(query.limit ?? LIST_DEFAULT_LIMIT, 1), LIST_MAX_LIMIT);
  const all = await collectCustomerChats(customerId);
  let rest = all;
  if (query.cursor) {
    const { time, id } = readTimeCursor(query.cursor);
    const before = (item: CustomerListItem) => {
      const at = new Date(item.chat.lastMessageAt!).getTime();
      return at < time.getTime() || (at === time.getTime() && String(item.chat._id) < String(id));
    };
    rest = all.filter(before);
  }
  const page = rest.slice(0, limit);
  const names = await riderFirstNames(page.map((item) => item.chat));
  const several = page.filter((item) => (item.order.subOrders?.length ?? 0) > 1);
  const vendors = several.length ? await storeNames(several.map((item) => item.job.vendorId)) : new Map<string, string>();
  const last = page[page.length - 1];
  return {
    items: page.map((item) => {
      const vendorName = (item.order.subOrders?.length ?? 0) > 1 ? vendors.get(String(item.job.vendorId)) : undefined;
      return {
        ...riderChatOf(item.chat, item.state, names.get(String(item.chat.riderId)), vendorName),
        orderId: String(item.job.orderId),
        orderNumber: item.job.orderNumber ?? "",
        lastMessagePreview: item.chat.lastMessage?.body ?? "",
        lastMessageFromMe: item.chat.lastMessage?.from === DELIVERY_CHAT_SIDE.CUSTOMER,
        lastMessageAt: iso(item.chat.lastMessageAt),
      };
    }),
    nextCursor: last && rest.length > limit ? encodeTimeCursor({ createdAt: last.chat.lastMessageAt, _id: last.chat._id }) : null,
    unreadCount: unreadOf(all),
  };
}

/** The customer's unread count over their list: GET /me/overview's `unreadRiderChatMessageCount`. */
export async function customerChatUnreadCount(customerId: string): Promise<number> {
  if (!(await isRiderChatOn())) return 0;
  return unreadOf(await collectCustomerChats(customerId, { unreadOnly: true }));
}

/** The ETag basis of GET /rider-chats: changes whenever the list's body would. */
export async function customerChatListVersion(customerId: string): Promise<string> {
  if (!(await isRiderChatOn())) return "off";
  const basis = (await collectCustomerChats(customerId)).map((item) => [
    String(item.chat._id),
    item.chat.revision ?? 0,
    item.chat.unreadForCustomer ?? 0,
    item.chat.riderReadAt ? new Date(item.chat.riderReadAt).getTime() : 0,
    item.state.open,
    item.state.closedReason,
  ]);
  return createHash("sha1").update(JSON.stringify(basis)).digest("base64url");
}

async function customerChatSummary(context: CustomerChatContext): Promise<RiderChat> {
  const names = await riderFirstNames([context.chat]);
  let vendorName: string | undefined;
  if ((context.order.subOrders?.length ?? 0) > 1 && context.job.vendorId) {
    const vendor = await Vendor.findById(context.job.vendorId).select("storeName").lean<{ storeName?: string } | null>();
    vendorName = vendor?.storeName;
  }
  return riderChatOf(context.chat, context.state, names.get(String(context.chat.riderId)), vendorName);
}

/** GET /orders/{id}/rider-chats/{jobId}/messages: newest first, with the chat. Closed chats stay readable. */
export async function customerChatMessages(
  customerId: string,
  orderId: string,
  jobId: string,
  query: { cursor?: string; limit?: number } = {},
): Promise<RiderChatMessagePage> {
  await assertChatOn();
  const context = await openCustomerChat(customerId, orderId, jobId, true);
  const { page, nextCursor } = await messagePage(context.chat._id, query);
  return { items: page.map(customerMessageOf), nextCursor, chat: await customerChatSummary(context) };
}

/**
 * POST /orders/{id}/rider-chats/{jobId}/messages: the customer writes to the
 * rider. `clientMessageId` is the app's UUID for the message: a retry answers
 * the message already sent. Refused with `CHAT_CLOSED` once the chat is closed.
 */
export async function sendCustomerChatMessage(
  customerId: string,
  orderId: string,
  jobId: string,
  input: { message: string; clientMessageId: string },
  options: ChatSendOptions = {},
): Promise<RiderChatSendResult> {
  await assertChatOn();
  const context = await openCustomerChat(customerId, orderId, jobId, true);
  const body = normalizeChatText(input.message);

  const stored = await DeliveryChatMessage.findOne({
    chatId: context.chat._id,
    from: DELIVERY_CHAT_SIDE.CUSTOMER,
    clientMessageId: input.clientMessageId,
  }).lean<MessageRow | null>();
  if (stored) {
    const chat = (await DeliveryChat.findById(context.chat._id).lean<ChatRow | null>()) ?? context.chat;
    return { chat: await customerChatSummary({ ...context, chat }), message: customerMessageOf(stored) };
  }
  if (!context.state.open) throw chatClosed(context.state.closedReason);

  const sent = await appendMessage({
    chat: context.chat,
    from: DELIVERY_CHAT_SIDE.CUSTOMER,
    senderId: customerId,
    body,
    clientMessageId: input.clientMessageId,
    now: new Date(),
  });
  if (!sent.duplicate) {
    const notify = () =>
      notifyRiderOfCustomerMessage({
        chatId: sent.chat._id,
        jobId: context.job._id,
        orderNumber: context.job.orderNumber,
        riderId: sent.chat.riderId,
        customerName: customerNameOf(context.order, null),
        body,
      });
    if (options.defer) options.defer(notify);
    else await notify();
  }
  return { chat: await customerChatSummary({ ...context, chat: sent.chat }), message: customerMessageOf(sent.message) };
}

/** POST /orders/{id}/rider-chats/{jobId}/read: what is still unread in this chat. */
export async function markCustomerChatRead(customerId: string, orderId: string, jobId: string): Promise<RiderChatReadResult> {
  await assertChatOn();
  const { chat } = await openCustomerChat(customerId, orderId, jobId, false);
  if (chat.unreadForCustomer > 0) {
    await DeliveryChat.updateOne(
      { _id: chat._id, unreadForCustomer: { $gt: 0 } },
      { $set: { unreadForCustomer: 0, customerReadAt: new Date() }, $inc: { revision: 1 } },
    );
    await markChatNoticeRead(customerId, chat._id);
  }
  return { unreadCount: 0 };
}

/** The ETag basis of GET /orders/{id}/rider-chats/{jobId}/messages; see `riderChatVersion`. */
export async function customerChatVersion(customerId: string, orderId: string, jobId: string): Promise<string> {
  try {
    if (!(await isRiderChatOn())) return "off";
    const { chat, state, job } = await openCustomerChat(customerId, orderId, jobId, false);
    return [String(chat._id), chat.revision ?? 0, state.open ? "open" : state.closedReason, job.status, String(job.riderId ?? "")].join(":");
  } catch {
    return `refused:${Date.now()}`;
  }
}

// ---------------------------------------------------------------------------
// The store's side

export interface AdminChatMessage {
  id: string;
  from: DeliveryChatSide;
  /** Who wrote it, by name. */
  senderName: string;
  body: string;
  createdAt: string;
}

export interface AdminJobChat {
  id: string;
  riderId: string;
  riderName: string;
  customerName: string;
  open: boolean;
  closedReason?: string;
  closedAt?: string;
  /** The newest `TRANSCRIPT_MESSAGE_LIMIT` messages, oldest first. */
  messages: AdminChatMessage[];
  /** There are older messages than the ones listed. */
  truncated: boolean;
  createdAt: string;
}

/**
 * Everything said in a job's chats (one per rider the job has had), read-only,
 * for the delivery job's page: staff read it for disputes and support. Read
 * even where the store has chat off. Messages oldest first.
 */
export async function jobChatTranscript(jobId: string): Promise<AdminJobChat[]> {
  if (!isValidObjectId(jobId)) return [];
  await connectDB();
  const chats = await DeliveryChat.find({ jobId }).sort({ createdAt: 1, _id: 1 }).lean<ChatRow[]>();
  if (!chats.length) return [];
  const job = await DeliveryJob.findById(jobId).select(CHAT_JOB_FIELDS).lean<ChatJobRow | null>();
  const order = job ? await loadChatOrder(job.orderId) : null;
  const users = new Map(
    (
      await User.find({ _id: { $in: [...new Set(chats.flatMap((chat) => [String(chat.riderId), String(chat.customerId)]))] } })
        .select("name")
        .lean<Array<{ _id: unknown; name?: string }>>()
    ).map((user) => [String(user._id), user.name?.trim() ?? ""]),
  );
  const result: AdminJobChat[] = [];
  for (const chat of chats) {
    const state = job ? stateOfChat(chat, job, order) : ({ open: false } as ChatState);
    const closedAt = chat.closedAt ?? state.closedAt;
    const rows = await DeliveryChatMessage.find({ chatId: chat._id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(TRANSCRIPT_MESSAGE_LIMIT + 1)
      .lean<MessageRow[]>();
    const riderName = users.get(String(chat.riderId)) || "Rider";
    const customerName = customerNameOf(order, { id: String(chat.customerId), name: users.get(String(chat.customerId)) }) || "Customer";
    result.push({
      id: String(chat._id),
      riderId: String(chat.riderId),
      riderName,
      customerName,
      open: state.open,
      ...(state.open ? {} : { closedReason: chat.closedReason ?? state.closedReason, closedAt: closedAt ? iso(closedAt) : undefined }),
      messages: rows
        .slice(0, TRANSCRIPT_MESSAGE_LIMIT)
        .reverse()
        .map((row) => ({
          id: String(row._id),
          from: row.from,
          senderName: row.from === DELIVERY_CHAT_SIDE.RIDER ? riderName : customerName,
          body: row.body,
          createdAt: iso(row.createdAt),
        })),
      truncated: rows.length > TRANSCRIPT_MESSAGE_LIMIT,
      createdAt: iso(chat.createdAt),
    });
  }
  return result;
}
