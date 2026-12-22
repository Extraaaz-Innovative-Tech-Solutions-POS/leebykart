import mongoose, {
  Schema,
  type Document,
  type Model,
  type Types,
} from "mongoose";
import {
  SAVED_REPLY_BODY_MAX_LENGTH,
  SAVED_REPLY_TITLE_MAX_LENGTH,
} from "@/lib/conversations/saved-reply-limits";

/**
 * A reply a store keeps ready to send again — "Where is my order?", "Our
 * return window is 30 days" — which its team puts in the reply box instead of
 * typing it out.
 *
 * Owned by the store a conversation belongs to: the platform's own, or one
 * seller's. Everyone who may reply in that store's conversations may use and
 * keep them, so the answers stay the same whoever is on shift.
 */
export interface IConversationSavedReply extends Document {
  ownerType: "platform" | "vendor";
  ownerVendorId?: Types.ObjectId;
  title: string;
  body: string;
  createdByUserId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ConversationSavedReplySchema = new Schema<IConversationSavedReply>(
  {
    ownerType: {
      type: String,
      enum: ["platform", "vendor"],
      required: true,
    },
    ownerVendorId: { type: Schema.Types.ObjectId, ref: "Vendor" },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: SAVED_REPLY_TITLE_MAX_LENGTH,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: SAVED_REPLY_BODY_MAX_LENGTH,
    },
    createdByUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true },
);

// A store's replies, in the order they are listed.
ConversationSavedReplySchema.index({ ownerType: 1, ownerVendorId: 1, title: 1 });

export const ConversationSavedReply: Model<IConversationSavedReply> =
  mongoose.models.ConversationSavedReply ||
  mongoose.model<IConversationSavedReply>(
    "ConversationSavedReply",
    ConversationSavedReplySchema,
  );
