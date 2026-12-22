/**
 * The rider's notifications: the list and marking them read.
 *
 * Only the Rider app's: the rider's jobs, cash and payouts (`type`
 * `delivery_job`), an applicant's or rider's application (`rider_application`)
 * and a rider's documents (`rider_document`). The table of every one, with
 * the link it opens, is in devices.ts. A notification the same person
 * receives as a shopper stays in the shopper app. The store keeps them for 30
 * days.
 */
import * as z from "zod";

import { ListQuery, listOf } from "./common";

/** GET /notifications. Newest first. */
export const NotificationListQuery = ListQuery.extend({
  /** Only the unread ones. */
  unreadOnly: z.boolean().optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuery>;

export const NotificationItem = z.object({
  id: z.string(),
  /** The store's own word: `delivery_job`, `rider_application` or `rider_document`; show another as a plain notice. */
  type: z.string(),
  /** In the language the store wrote it in. */
  title: z.string(),
  message: z.string(),
  /**
   * The Rider app path it leads to, with the locale in front
   * (`RIDER_PUSH_LINK_PATTERNS`, links.ts): `/en/rider/jobs/{id}` (that job),
   * `/en/rider/jobs`, `/en/rider/cash`, `/en/rider/payouts`,
   * `/en/rider/application` or `/en/rider/documents`.
   */
  link: z.string().optional(),
  read: z.boolean(),
  createdAt: z.string(),
});
export type NotificationItem = z.infer<typeof NotificationItem>;

export const NotificationList = listOf(NotificationItem).extend({
  /** For the badge: unread notifications in all, not only on this page. */
  unreadCount: z.number().int(),
});
export type NotificationList = z.infer<typeof NotificationList>;

/** PATCH /notifications: mark some, or all, read. */
export const MarkNotificationsReadRequest = z.object({
  /** These. Ids that are not the rider's are skipped. */
  ids: z.array(z.string()).max(100).optional(),
  /** Every unread one. */
  all: z.boolean().optional(),
});
export type MarkNotificationsReadRequest = z.infer<typeof MarkNotificationsReadRequest>;

/** The answer to PATCH /notifications. */
export const NotificationsReadResult = z.object({
  unreadCount: z.number().int(),
});
export type NotificationsReadResult = z.infer<typeof NotificationsReadResult>;
