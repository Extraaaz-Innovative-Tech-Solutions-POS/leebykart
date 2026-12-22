import { LIST_DEFAULT_LIMIT } from "@/contracts/mobile/rider/v1/common";
import {
  MarkNotificationsReadRequest,
  NotificationList,
  NotificationListQuery,
  NotificationsReadResult,
} from "@/contracts/mobile/rider/v1/notifications";
import { markAppNotificationsRead, readNotificationPage } from "@/lib/api-core/notification-inbox";
import { defineRoute } from "@/lib/api-core/registry";
import { requireRiderApplicant } from "@/lib/delivery/applicant-access";

/**
 * GET /notifications: the rider's delivery notifications, or an applicant's
 * news of their application, newest first. The
 * same inbox the shopper and business apps read (notification-inbox.ts), as
 * the Rider app's.
 */
export const riderNotificationListRoute = defineRoute({
  id: "notifications.list",
  method: "GET",
  path: "/notifications",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:notifications:list", preset: "lenient" },
  input: NotificationListQuery,
  output: NotificationList,
  handler: async ({ input, session, locale }) => {
    const rider = await requireRiderApplicant(session);
    return readNotificationPage({
      userId: rider.userId,
      app: "rider",
      locale,
      limit: input.limit ?? LIST_DEFAULT_LIMIT,
      cursor: input.cursor,
      unreadOnly: input.unreadOnly,
    });
  },
});

/**
 * PATCH /notifications: mark the named notifications read, or all of them.
 * Only the Rider app's: the person's notifications as a shopper stay unread
 * in their shopper app.
 */
export const riderNotificationsMarkReadRoute = defineRoute({
  id: "notifications.mark-read",
  method: "PATCH",
  path: "/notifications",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:notifications:read", preset: "lenient" },
  demo: "default",
  input: MarkNotificationsReadRequest,
  output: NotificationsReadResult,
  handler: async ({ input, session }) => {
    const rider = await requireRiderApplicant(session);
    return markAppNotificationsRead({ userId: rider.userId, app: "rider", ids: input.ids, all: input.all });
  },
});
