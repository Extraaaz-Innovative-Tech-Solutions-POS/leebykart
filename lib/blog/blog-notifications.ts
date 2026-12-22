import "server-only";

import { Types } from "mongoose";
import {
  PUBLIC_BLOG_FILTER,
  publishedBlogDateCondition,
} from "@/lib/blog/storefront-blog-posts";
import {
  forEachBlogAudienceBatch,
  isInBlogAudience,
  type BlogAudienceMember,
} from "@/lib/blog/blog-audience";
import { unsubscribeTokenForEmail } from "@/lib/customers/marketing-consent";
import { getLocaleRouting } from "@/lib/i18n/locale-routing";
import { connectDB } from "@/lib/db";
import { isDemoModeEnabled } from "@/lib/demo-mode";
import {
  blogOneClickUnsubscribeUrl,
  blogPostEmail,
} from "@/lib/email/blog-post-email";
import {
  findSentEmailByKeyPrefix,
  isEmailDeliveryConfigured,
  sendEmailWithOutcome,
} from "@/lib/email/email";
import { takeBulkEmailSlot } from "@/lib/email/bulk-email-pace";
import { BlogCategory, BlogNotificationJob, BlogPost } from "@/models";
import type { IBlogNotificationJob } from "@/models/blog-notification-job.model";
import { EmailDelivery } from "@/models/email-delivery.model";
import { getSettingsLean, type ISettingsData } from "@/models/settings.model";

/**
 * The worker behind "Notify subscribers": one email per subscriber per post.
 *
 * Shaped like the account email queue (lib/auth/account-email-queue.ts): a job
 * is claimed under a lease, a run stops at a time budget, and it shares that
 * queue's 20 emails a minute. Started straight after a post is saved
 * (`afterResponse`) and drained every minute by /api/cron/blog-notifications.
 *
 * A failure that is not one bad address is probably the mail server, so it stops
 * the run and holds the post's other rows back, instead of burning through the
 * list against a server that is down.
 */

/** A run stops claiming after this long; the cron route allows 60s. */
const RUN_BUDGET_MS = 45_000;
/** Longer than one SMTP send can block, so a live send keeps its job. */
const LEASE_MS = 3 * 60_000;
const MAX_ATTEMPTS = 5;
const RETRY_DELAY_MS = 15 * 60_000;
const INSERT_CHUNK = 500;

function deliveryKeyPrefix(jobId: Types.ObjectId) {
  return `blog-post:${String(jobId)}:`;
}

/** Whether a bulk insert failed only on rows that were already there. */
function onlyDuplicates(error: unknown): boolean {
  const bulk = error as {
    code?: number;
    writeErrors?: { code?: number; err?: { code?: number } }[];
  } | null;
  if (bulk?.writeErrors?.length) {
    return bulk.writeErrors.every(
      (row) => (row.code ?? row.err?.code) === 11000,
    );
  }
  return bulk?.code === 11000;
}

async function insertJobs(postId: Types.ObjectId, members: BlogAudienceMember[]) {
  if (members.length === 0) return;
  const now = new Date();
  try {
    await BlogNotificationJob.insertMany(
      members.map(({ email, locale }) => ({
        postId,
        email,
        locale,
        status: "queued",
        attempts: 0,
        nextAttemptAt: now,
      })),
      { ordered: false },
    );
  } catch (error) {
    if (!onlyDuplicates(error)) throw error;
  }
}

/**
 * A row for everyone on the list for every post that is live and asked to notify. The
 * post is marked only after all its inserts finish, so a run that dies part way
 * is simply run again; the unique index keeps the rows it already wrote.
 */
async function queueDuePosts(): Promise<number> {
  const posts = await BlogPost.find({
    ...PUBLIC_BLOG_FILTER,
    ...publishedBlogDateCondition(),
    notifySubscribers: true,
    notificationQueuedAt: null,
  })
    .select("_id")
    .lean<{ _id: Types.ObjectId }[]>();

  for (const post of posts) {
    await forEachBlogAudienceBatch(INSERT_CHUNK, (members) =>
      insertJobs(post._id, members),
    );
    // Bookkeeping, not an edit: the post's `updatedAt` feeds the sitemap.
    await BlogPost.updateOne(
      { _id: post._id, notificationQueuedAt: null },
      { $set: { notificationQueuedAt: new Date() } },
      { timestamps: false },
    );
  }
  return posts.length;
}

async function claimJob() {
  const now = new Date();
  return BlogNotificationJob.findOneAndUpdate(
    {
      $or: [
        { status: "queued", nextAttemptAt: { $lte: now } },
        // A run that died mid-send: its lease ran out.
        { status: "sending", leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: "sending",
        leaseUntil: new Date(now.getTime() + LEASE_MS),
      },
      $inc: { attempts: 1 },
    },
    { returnDocument: "after", sort: { nextAttemptAt: 1, _id: 1 } },
  );
}

/** Settle a job for good. Only the worker holding it: a lost lease belongs to the newer run. */
async function settleJob(
  job: IBlogNotificationJob,
  status: "sent" | "failed" | "skipped",
  error?: string,
) {
  await BlogNotificationJob.updateOne(
    { _id: job._id, status: "sending", attempts: job.attempts },
    { $set: { status, leaseUntil: null, error: error ?? null } },
  );
}

/**
 * Try this row again later, unless it has had its tries, and hold the post's
 * other waiting rows back too. The caller then stops the run.
 */
async function backOff(job: IBlogNotificationJob, error?: string) {
  const later = new Date(Date.now() + RETRY_DELAY_MS);
  if (job.attempts >= MAX_ATTEMPTS) {
    await settleJob(job, "failed", error);
  } else {
    await BlogNotificationJob.updateOne(
      { _id: job._id, status: "sending", attempts: job.attempts },
      {
        $set: {
          status: "queued",
          leaseUntil: null,
          nextAttemptAt: later,
          error: error ?? null,
        },
      },
    );
  }
  await BlogNotificationJob.updateMany(
    { postId: job.postId, status: "queued", nextAttemptAt: { $lt: later } },
    { $set: { nextAttemptAt: later } },
  );
}

/** Returns whether the run should stop. */
async function processJob(
  job: IBlogNotificationJob,
  settings: ISettingsData,
): Promise<boolean> {
  try {
    // A run that died after its email went out must not send a second one.
    if (await findSentEmailByKeyPrefix(deliveryKeyPrefix(job._id))) {
      await settleJob(job, "sent");
      return false;
    }
    // Its last try died before it could report. It may have gone out or not;
    // sending again could be the second copy.
    if (job.attempts > MAX_ATTEMPTS) {
      await settleJob(job, "failed", "The last attempt never finished");
      return false;
    }

    const post = await BlogPost.findOne({
      _id: job.postId,
      ...PUBLIC_BLOG_FILTER,
      ...publishedBlogDateCondition(),
    })
      .select(
        "title slug excerpt content featuredImage authorName publishedAt readingTime categoryIds",
      )
      .lean<{
        title: string;
        slug: string;
        excerpt?: string;
        content?: string;
        featuredImage?: { url?: string; alt?: string };
        authorName?: string;
        publishedAt?: Date | null;
        readingTime?: number;
        categoryIds?: Types.ObjectId[];
      } | null>();
    const token =
      post && (await isInBlogAudience(job.email))
        ? await unsubscribeTokenForEmail(job.email)
        : null;
    if (!post || !token) {
      await settleJob(job, "skipped");
      return false;
    }

    const category = post.categoryIds?.[0]
      ? await BlogCategory.findById(post.categoryIds[0])
          .select("name")
          .lean<{ name?: string } | null>()
      : null;
    const { subject, html, text } = await blogPostEmail({
      post,
      categoryName: category?.name,
      token,
      locale: job.locale || (await getLocaleRouting()).storeDefault,
      settings,
    });

    // Taken only when an email is really about to go: the per-minute allowance
    // counts sends, not the jobs that turned out to need none. With none left
    // the job goes back as it was, with no attempt spent, and the run stops.
    if (!(await takeBulkEmailSlot())) {
      await BlogNotificationJob.updateOne(
        { _id: job._id, status: "sending", attempts: job.attempts },
        { $set: { status: "queued", leaseUntil: null }, $inc: { attempts: -1 } },
      );
      return true;
    }
    await BlogNotificationJob.updateOne(
      { _id: job._id },
      { $set: { lastAttemptAt: new Date() } },
    );
    const dedupeKey = `${deliveryKeyPrefix(job._id)}${job.attempts}`;
    const result = await sendEmailWithOutcome({
      to: job.email,
      subject,
      html,
      text,
      settings,
      // Marketing: the outbox's own suppression check backs up the one above.
      category: "marketing",
      // One try: this queue retries, not the shared outbox, and a new key per
      // try, because a reused key reports success for a failed row.
      maxAttempts: 1,
      dedupeKey,
      headers: {
        "List-Unsubscribe": `<${blogOneClickUnsubscribeUrl(token)}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
    if (result.sent) {
      await settleJob(job, "sent");
      return false;
    }
    // Refused by that check in the moment since ours: nothing was tried.
    if (!result.error) {
      await settleJob(job, "skipped");
      return false;
    }

    const delivery = await EmailDelivery.findOne({ dedupeKey })
      .select("hardBounce")
      .lean<{ hardBounce?: boolean } | null>();
    // The outbox has already marked the address invalid on the marketing list.
    if (delivery?.hardBounce) {
      await settleJob(job, "failed", result.error);
      return false;
    }
    await backOff(job, result.error);
    return true;
  } catch (error) {
    // Our own fault (a database blip, say). Same caution as a failed send.
    const message =
      error instanceof Error ? error.message.slice(0, 500) : "Unknown error";
    console.error("Blog notification job failed:", message);
    await backOff(job, message);
    return true;
  }
}

/**
 * Queue what is newly due and send what the shared allowance permits
 * (lib/email/bulk-email-pace.ts).
 */
export async function processBlogNotifications() {
  // A demo site sends nothing, and a store with no email set up has nothing to
  // try with: both leave every row and every attempt as it was.
  if (isDemoModeEnabled()) return { queuedPosts: 0, processed: 0 };
  await connectDB();
  const settings = await getSettingsLean();
  if (!isEmailDeliveryConfigured(settings)) {
    return { queuedPosts: 0, processed: 0 };
  }

  const startedAt = Date.now();
  const queuedPosts = await queueDuePosts();
  let processed = 0;

  while (Date.now() - startedAt < RUN_BUDGET_MS) {
    const job = await claimJob();
    if (!job) break;
    processed += 1;
    if (await processJob(job, settings)) break;
  }

  return { queuedPosts, processed };
}
