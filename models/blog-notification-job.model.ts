import mongoose, { Schema, type Model } from "mongoose";

/**
 * One blog post's email to one subscriber (lib/blog/blog-notifications.ts).
 *
 * No TTL, on purpose: this table is what keeps a post from being sent to an
 * address twice. The outbox's `EmailDelivery.dedupeKey` cannot do that, because
 * those rows expire.
 */
export type BlogNotificationJobStatus =
  | "queued"
  | "sending"
  | "sent"
  | "failed"
  | "skipped";

export interface IBlogNotificationJob {
  _id: mongoose.Types.ObjectId;
  postId: mongoose.Types.ObjectId;
  email: string;
  /** The customer's language when queued; the store's default without one. */
  locale?: string;
  status: BlogNotificationJobStatus;
  attempts: number;
  nextAttemptAt?: Date | null;
  leaseUntil?: Date | null;
  /** When an email last really went to the mail server; the per-minute pace counts these. */
  lastAttemptAt?: Date | null;
  error?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const BlogNotificationJobSchema = new Schema<IBlogNotificationJob>(
  {
    postId: { type: Schema.Types.ObjectId, ref: "BlogPost", required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    locale: { type: String },
    status: {
      type: String,
      enum: ["queued", "sending", "sent", "failed", "skipped"],
      default: "queued",
    },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date },
    leaseUntil: { type: Date },
    lastAttemptAt: { type: Date },
    error: { type: String },
  },
  { timestamps: true },
);

BlogNotificationJobSchema.index({ postId: 1, email: 1 }, { unique: true });
// The worker's two claims: what is due, and what a dead run left under a lease.
BlogNotificationJobSchema.index({ status: 1, nextAttemptAt: 1 });
BlogNotificationJobSchema.index({ status: 1, leaseUntil: 1 });
// The post form's counts, and pushing back a post's waiting rows.
BlogNotificationJobSchema.index({ postId: 1, status: 1 });
// The per-minute pace.
BlogNotificationJobSchema.index({ lastAttemptAt: 1 });
// Erasing an address.
BlogNotificationJobSchema.index({ email: 1 });

export const BlogNotificationJob: Model<IBlogNotificationJob> =
  mongoose.models.BlogNotificationJob ||
  mongoose.model<IBlogNotificationJob>("BlogNotificationJob", BlogNotificationJobSchema);
