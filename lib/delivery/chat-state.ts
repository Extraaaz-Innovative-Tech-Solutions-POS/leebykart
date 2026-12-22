import { connectDB } from "@/lib/db";
import { DeliveryChat, type IDeliveryChat } from "@/models/delivery-chat.model";
import { DELIVERY_JOB_STATUS, type DeliveryJobStatus, type IDeliveryJob } from "@/models/delivery-job.model";
import { Order } from "@/models/order.model";
import { consignmentCancelled } from "./cancellation";

/**
 * Whether a rider chat is open, worked out from its job (the Rider chat run,
 * chat.ts): the job is the truth and the chat never stores "open". Kept apart
 * from the service so the retention sweep can use it without the rest.
 *
 * - Open: the job is `assigned`, `picked_up` or `failed_attempt`, its rider is
 *   the chat's rider, and neither the order nor this consignment is cancelled.
 * - Closed for good otherwise: `delivered`, `returned`, `cancelled` (the job,
 *   or its order while the rider holds it), `reassigned` (the job is another
 *   rider's, or nobody's). A job given back to the same rider reopens it.
 */
export const CHAT_CLOSED_REASON = {
  DELIVERED: "delivered",
  RETURNED: "returned",
  CANCELLED: "cancelled",
  REASSIGNED: "reassigned",
} as const;
export type ChatClosedReason = (typeof CHAT_CLOSED_REASON)[keyof typeof CHAT_CLOSED_REASON];

/** The statuses in which a rider holds the job and its chat is open. */
export const CHAT_OPEN_JOB_STATUSES: DeliveryJobStatus[] = [
  DELIVERY_JOB_STATUS.ASSIGNED,
  DELIVERY_JOB_STATUS.PICKED_UP,
  DELIVERY_JOB_STATUS.FAILED_ATTEMPT,
];

/** What the state needs of a job. */
export type ChatJobRow = Pick<
  IDeliveryJob,
  "_id" | "orderId" | "subOrderId" | "vendorId" | "status" | "orderNumber" | "assignedAt" | "history" | "createdAt" | "updatedAt"
> &
  Partial<Pick<IDeliveryJob, "riderId" | "pickedUpAt" | "deliveredAt" | "returnedAt" | "cancelledAt">>;

export const CHAT_JOB_FIELDS =
  "orderId subOrderId vendorId status riderId orderNumber assignedAt pickedUpAt deliveredAt returnedAt cancelledAt history createdAt updatedAt";

/** What the state and the names need of an order. */
export interface ChatOrderRow {
  _id: unknown;
  status?: string;
  customerId?: unknown;
  cancelledAt?: Date;
  subOrders?: Array<{ _id?: unknown; status?: string }>;
  shippingAddress?: { fullName?: string; firstName?: string; lastName?: string };
}

export const CHAT_ORDER_FIELDS =
  "status customerId cancelledAt subOrders._id subOrders.status shippingAddress.fullName shippingAddress.firstName shippingAddress.lastName";

export interface ChatState {
  open: boolean;
  closedReason?: ChatClosedReason;
  closedAt?: Date;
}

const asDate = (value: unknown): Date | undefined => {
  if (!value) return undefined;
  const date = new Date(value as string | number | Date);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

/**
 * When the job was taken off the rider: the first "unassigned" in its history
 * since the chat began, else the latest one, else when it was given to the
 * next rider, else when it last changed.
 */
function takenOffAt(job: ChatJobRow, since: Date | undefined): Date {
  const events = (job.history ?? []).filter((entry) => entry.event === "unassigned");
  const after = since ? events.find((entry) => new Date(entry.at) >= since) : undefined;
  const found = after ?? events[events.length - 1];
  return asDate(found?.at) ?? asDate(job.assignedAt) ?? asDate(job.updatedAt) ?? new Date();
}

/**
 * The state of the chat `riderId` has on `job`. `chatSince` is when the chat
 * was made (it dates a reassignment); `order` dates an order cancelled while
 * the rider holds the parcel.
 */
export function chatStateOf(
  job: ChatJobRow,
  riderId: unknown,
  options: { orderCancelled: boolean; order?: Pick<ChatOrderRow, "cancelledAt"> | null; chatSince?: Date },
): ChatState {
  const closed = (closedReason: ChatClosedReason, at: unknown): ChatState => ({
    open: false,
    closedReason,
    closedAt: asDate(at) ?? asDate(job.updatedAt) ?? new Date(),
  });
  const mine = Boolean(job.riderId) && String(job.riderId) === String(riderId);
  if (!mine) return closed(CHAT_CLOSED_REASON.REASSIGNED, takenOffAt(job, options.chatSince));
  switch (job.status) {
    case DELIVERY_JOB_STATUS.DELIVERED:
      return closed(CHAT_CLOSED_REASON.DELIVERED, job.deliveredAt);
    case DELIVERY_JOB_STATUS.RETURNED:
      return closed(CHAT_CLOSED_REASON.RETURNED, job.returnedAt);
    case DELIVERY_JOB_STATUS.CANCELLED:
      return closed(CHAT_CLOSED_REASON.CANCELLED, job.cancelledAt);
    case DELIVERY_JOB_STATUS.ASSIGNED:
    case DELIVERY_JOB_STATUS.PICKED_UP:
    case DELIVERY_JOB_STATUS.FAILED_ATTEMPT:
      return options.orderCancelled
        ? closed(CHAT_CLOSED_REASON.CANCELLED, options.order?.cancelledAt)
        : { open: true };
    default:
      return closed(CHAT_CLOSED_REASON.REASSIGNED, takenOffAt(job, options.chatSince));
  }
}

/** The state of a chat row against its job and order. */
export function stateOfChat(chat: Pick<IDeliveryChat, "riderId" | "createdAt">, job: ChatJobRow, order: ChatOrderRow | null): ChatState {
  return chatStateOf(job, chat.riderId, {
    orderCancelled: consignmentCancelled(order, job.subOrderId),
    order,
    chatSince: asDate(chat.createdAt),
  });
}

export async function loadChatOrder(orderId: unknown): Promise<ChatOrderRow | null> {
  await connectDB();
  return Order.findById(orderId).select(CHAT_ORDER_FIELDS).lean<ChatOrderRow | null>();
}

/**
 * Writes what the chat now is onto its row, when it differs: a chat seen
 * closed gets `closedAt` (what the retention sweep dates its deletion from),
 * written once and then kept, and one that is open again (the job came back to
 * the rider) loses it. Returns the row as it now stands and its state, with
 * the stored `closedAt`.
 */
export async function recordChatState<T extends Pick<IDeliveryChat, "_id" | "closedAt" | "closedReason">>(
  chat: T,
  state: ChatState,
): Promise<{ chat: T; state: ChatState }> {
  if (state.open) {
    if (!chat.closedAt && !chat.closedReason) return { chat, state };
    await DeliveryChat.updateOne({ _id: chat._id }, { $unset: { closedAt: "", closedReason: "" }, $inc: { revision: 1 } });
    const next = { ...chat };
    delete next.closedAt;
    delete next.closedReason;
    return { chat: next, state };
  }
  if (chat.closedAt && chat.closedReason === state.closedReason) {
    return { chat, state: { ...state, closedAt: new Date(chat.closedAt) } };
  }
  await DeliveryChat.updateOne(
    { _id: chat._id },
    { $set: { closedAt: state.closedAt, closedReason: state.closedReason }, $inc: { revision: 1 } },
  );
  return { chat: { ...chat, closedAt: state.closedAt, closedReason: state.closedReason }, state };
}
