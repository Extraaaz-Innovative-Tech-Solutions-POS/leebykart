import type { Types } from "mongoose";
import { mongoose } from "@/lib/db";
import { DELIVERY_CHAT_SIDE, type DeliveryChatSide } from "./delivery-chat.model";

const { Schema, models, model } = mongoose;

/** One text message of a rider chat (delivery-chat.model.ts). */
export const DELIVERY_CHAT_MESSAGE_MAX_LENGTH = 1000;

export interface IDeliveryChatMessage {
  _id: Types.ObjectId;
  chatId: Types.ObjectId;
  jobId: Types.ObjectId;
  from: DeliveryChatSide;
  /** The User who wrote it. */
  senderId: Types.ObjectId;
  body: string;
  /** The sender's key for this message: a retry of the send carries the same one. */
  clientMessageId?: string;
  createdAt: Date;
}

const DeliveryChatMessageSchema = new Schema<IDeliveryChatMessage>(
  {
    chatId: { type: Schema.Types.ObjectId, ref: "DeliveryChat", required: true },
    jobId: { type: Schema.Types.ObjectId, ref: "DeliveryJob", required: true },
    from: { type: String, enum: Object.values(DELIVERY_CHAT_SIDE), required: true },
    senderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    body: { type: String, required: true, maxlength: DELIVERY_CHAT_MESSAGE_MAX_LENGTH },
    clientMessageId: { type: String, maxlength: 128 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// A thread, newest first.
DeliveryChatMessageSchema.index({ chatId: 1, createdAt: -1, _id: -1 });
// A retried send answers the message already stored. Per side, so one side's key never answers the other's.
DeliveryChatMessageSchema.index(
  { chatId: 1, from: 1, clientMessageId: 1 },
  { unique: true, partialFilterExpression: { clientMessageId: { $type: "string" } } },
);
DeliveryChatMessageSchema.index({ jobId: 1 });

export const DeliveryChatMessage =
  models.DeliveryChatMessage || model<IDeliveryChatMessage>("DeliveryChatMessage", DeliveryChatMessageSchema);
