import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { isValidObjectId } from "@/lib/api/validate";
import { countBlogAudience } from "@/lib/blog/blog-audience";
import { isEmailDeliveryConfigured } from "@/lib/email/email";
import { BlogNotificationJob } from "@/models";
import { getSettingsLean } from "@/models/settings.model";

/**
 * What the post form says beside its "Notify subscribers" box: how many the
 * email would reach, whether email can go out at all, and how a post's own send
 * is going.
 */
export const GET = withApi({ auth: "admin" }, async ({ request }) => {
  const postId = request.nextUrl.searchParams.get("postId") || "";

  const [subscribers, settings, rows] = await Promise.all([
    countBlogAudience(),
    getSettingsLean(),
    postId && isValidObjectId(postId)
      ? BlogNotificationJob.aggregate<{ _id: string; count: number }>([
          { $match: { postId: new Types.ObjectId(postId) } },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ])
      : null,
  ]);

  const count = (status: string) =>
    rows?.find((row) => row._id === status)?.count ?? 0;

  return successResponse({
    subscribers,
    emailConfigured: isEmailDeliveryConfigured(settings),
    ...(rows
      ? {
          post: {
            queued: count("queued") + count("sending"),
            sent: count("sent"),
            failed: count("failed"),
          },
        }
      : {}),
  });
});
