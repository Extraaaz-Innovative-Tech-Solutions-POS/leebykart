import { BlogNotificationJob } from "@/models";

/**
 * A deleted account's address coming out of the blog email queue, whichever door
 * deleted the account: the shopper's own, or an admin's. Those rows keep the
 * address and have no TTL. Every post they could be queued for again is already
 * marked queued, so none is sent twice.
 *
 * Best-effort, like `cleanupDeletedUserReferences`: the account is already gone,
 * so a failure here is logged and never blocks the deletion.
 */
export async function eraseBlogNotifications(
  email: string | null | undefined,
): Promise<void> {
  if (!email) return;
  try {
    await BlogNotificationJob.deleteMany({ email: email.trim().toLowerCase() });
  } catch (err) {
    console.error("Failed to erase a deleted account's blog emails:", err);
  }
}
