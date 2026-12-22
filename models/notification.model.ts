/**
 * Notification Model
 * In-app notifications for users
 */

import mongoose, { Schema, Document, Model } from "mongoose";

export enum NotificationType {
  ORDER_PLACED = "order_placed",
  ORDER_STATUS = "order_status",
  ORDER_DELIVERED = "order_delivered",
  PAYMENT_RECEIVED = "payment_received",
  REVIEW_RECEIVED = "review_received",
  RETURN_REQUEST = "return_request",
  VENDOR_APPLICATION = "vendor_application",
  VENDOR_ACCESS_REQUEST = "vendor_access_request",
  PRODUCT_LOW_STOCK = "product_low_stock",
  COUPON_APPLIED = "coupon_applied",
  SUPPORT_MESSAGE = "support_message",
  QUOTE_REQUEST = "quote_request",
  QUOTE_OFFER = "quote_offer",
  CHAT_MESSAGE = "chat_message",
  BOOST_ACTIVATED = "boost_activated",
  BOOST_BOOKED = "boost_booked",
  BOOST_STARTS_TOMORROW = "boost_starts_tomorrow",
  BOOST_EXPIRING_SOON = "boost_expiring_soon",
  BOOST_ENDED = "boost_ended",
  BOOST_NOT_DELIVERED = "boost_not_delivered",
  BOOST_DAYS_RELEASED = "boost_days_released",
  /** Store credit added to a shopper's account (R8). */
  STORE_CREDIT = "store_credit",
  /** Loyalty points about to expire, or the tier that changes what they earn. */
  LOYALTY_POINTS = "loyalty_points",
  /**
   * The affiliate program: a new application for admins, and received /
   * approved / rejected / suspended / banned / reinstated for the applicant.
   * `referral` (P4-2) is its own type — an affiliate and a referrer are
   * different programs even though they share the tracking-code namespace.
   */
  AFFILIATE = "affiliate",
  /**
   * The referral ("Refer & Earn") program: a reward landed or a friend's
   * refund cancelled one (P2-3); a reward earned/cancelled and a referral
   * waiting on fraud review are the same type's own admin-facing events
   * (P4-2).
   */
  REFERRAL = "referral",
  /** A seller's payout was drawn up, sent, returned or called off. */
  PAYOUT = "payout",
  /** A rider picked up the parcel: the customer's delivery OTP. */
  DELIVERY_OTP = "delivery_otp",
  /** The delivery module's own news: a rider's job assigned or taken off them, a cash reminder, a parcel returned to the store. */
  DELIVERY_JOB = "delivery_job",
  /** A message in a rider's chat with the customer of a job: to the customer, or to the rider. */
  DELIVERY_CHAT = "delivery_chat",
  /** A delivery attempt failed: the customer told why, and what happens next. */
  DELIVERY_ATTEMPT = "delivery_attempt",
  /** A rider application: received, sent back for changes, approved or rejected; and the team told of a new one. */
  RIDER_APPLICATION = "rider_application",
  /** A rider's document is about to expire, has expired, or a renewal was decided. */
  RIDER_DOCUMENT = "rider_document",
  SYSTEM = "system",
}

/** Column limits, shared with the write that fits text to them. */
export const NOTIFICATION_TITLE_MAX_LENGTH = 100;
export const NOTIFICATION_MESSAGE_MAX_LENGTH = 500;

const existingNotificationModel = mongoose.models.Notification as
  | Model<INotification>
  | undefined;
const existingNotificationTypePath = existingNotificationModel?.schema.path(
  "type",
) as
  | { enumValues?: string[] }
  | undefined;
if (
  existingNotificationModel &&
  !Object.values(NotificationType).every((type) =>
    existingNotificationTypePath?.enumValues?.includes(type),
  )
) {
  delete mongoose.models.Notification;
}

interface INotification extends Document {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  data?: Record<string, unknown>;
  isRead: boolean;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    userId: {
      type: String,
      required: true,
    },
    type: {
      type: String,
      enum: Object.values(NotificationType),
      required: true,
    },
    title: {
      type: String,
      required: true,
      maxlength: NOTIFICATION_TITLE_MAX_LENGTH,
    },
    message: {
      type: String,
      required: true,
      maxlength: NOTIFICATION_MESSAGE_MAX_LENGTH,
    },
    link: {
      type: String,
    },
    data: {
      type: Schema.Types.Mixed,
    },
    isRead: {
      type: Boolean,
      default: false,
    },
    isArchived: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
NotificationSchema.index({ userId: 1, createdAt: -1 });
NotificationSchema.index({ userId: 1, isRead: 1 });
NotificationSchema.index({ userId: 1, isArchived: 1, createdAt: -1 });

/**
 * Serves the conditional-request validator on GET /api/notifications.
 *
 * The live surfaces poll, and most polls find nothing new. Rather than run the
 * five queries a full snapshot needs just to discover that, the route reads a
 * cheap pair — this user's document count and their newest `updatedAt` — and
 * answers 304 when neither moved. Every mutation moves one of them: a create
 * bumps both, a read/archive bumps `updatedAt` (Mongoose stamps it on
 * `updateMany`), a delete drops the count.
 *
 * `{ userId: 1, createdAt: -1 }` cannot serve the sort, so without this index
 * the validator degrades into an in-memory sort of the user's whole 30-day
 * notification window on every poll — the opposite of the saving.
 */
NotificationSchema.index({ userId: 1, updatedAt: -1 });

// Auto-delete old notifications after 30 days
NotificationSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 30 * 24 * 60 * 60 }
);

export const Notification: Model<INotification> =
  mongoose.models.Notification ||
  mongoose.model<INotification>("Notification", NotificationSchema);
