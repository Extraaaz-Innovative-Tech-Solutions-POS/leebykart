import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";

const { Schema, models, model } = mongoose;

/**
 * The chat between a store rider and the customer of a job they deliver (the
 * Rider chat run, lib/delivery/chat.ts). One per job and rider, made the first
 * time either side reads or writes it. It is NOT a store `Conversation`: the
 * store's inboxes, badges and escalation mail never see it.
 *
 * Whether the chat is open is never stored as the truth: the job is the truth
 * and it is worked out from the job at every read and send. `closedAt` and
 * `closedReason` are written once it is seen closed, only so the retention
 * sweep can find a chat to delete 90 days later; they are cleared if the job
 * comes back to the same rider.
 */
export const DELIVERY_CHAT_SIDE = { RIDER: "rider", CUSTOMER: "customer" } as const;
export type DeliveryChatSide = (typeof DELIVERY_CHAT_SIDE)[keyof typeof DELIVERY_CHAT_SIDE];

export interface IDeliveryChat {
  _id: Types.ObjectId;
  jobId: Types.ObjectId;
  orderId: Types.ObjectId;
  vendorId?: Types.ObjectId;
  /** The rider the chat is with: a User. A job taken off them keeps their (closed) chat. */
  riderId: Types.ObjectId;
  /** The registered customer who placed the order: a User. */
  customerId: Types.ObjectId;
  /** The customer's messages the rider has not read. */
  unreadForRider: number;
  /** The rider's messages the customer has not read. */
  unreadForCustomer: number;
  riderReadAt?: Date;
  customerReadAt?: Date;
  lastMessageAt?: Date;
  /** The newest message, cut for a list row. */
  lastMessage?: { body: string; from: DeliveryChatSide; at: Date };
  /** Bumped by every message and read: the basis of a read's ETag. */
  revision: number;
  closedAt?: Date;
  closedReason?: string;
  /** When the retention sweep last found the chat still open, so it looks elsewhere first. */
  purgeCheckedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DeliveryChatSchema = new Schema<IDeliveryChat>(
  {
    jobId: { type: Schema.Types.ObjectId, ref: "DeliveryJob", required: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    vendorId: { type: Schema.Types.ObjectId, ref: "Vendor" },
    riderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    unreadForRider: { type: Number, default: 0, min: 0 },
    unreadForCustomer: { type: Number, default: 0, min: 0 },
    riderReadAt: { type: Date },
    customerReadAt: { type: Date },
    lastMessageAt: { type: Date },
    lastMessage: {
      type: new Schema(
        {
          body: { type: String, required: true, maxlength: 300 },
          from: { type: String, enum: Object.values(DELIVERY_CHAT_SIDE), required: true },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
    },
    revision: { type: Number, default: 0 },
    closedAt: { type: Date },
    closedReason: { type: String, maxlength: 40 },
    purgeCheckedAt: { type: Date },
  },
  { timestamps: true },
);

// One chat per job and rider: what makes a lazy "make the chat" safe to repeat.
DeliveryChatSchema.index({ jobId: 1, riderId: 1 }, { unique: true });
// The rider's chat list.
DeliveryChatSchema.index({ riderId: 1, lastMessageAt: -1 });
// The customer's chats on an order, and their deletion with the account.
DeliveryChatSchema.index({ orderId: 1 });
DeliveryChatSchema.index({ customerId: 1 });
// The retention sweep.
DeliveryChatSchema.index({ closedAt: 1 });

export const DeliveryChat = models.DeliveryChat || model<IDeliveryChat>("DeliveryChat", DeliveryChatSchema);
