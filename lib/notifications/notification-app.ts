import { locales } from "@/config/i18n.config";

/**
 * Which of the store's apps a notification belongs to.
 *
 * - `shop`: the shopper app. Everything a person hears about as a customer:
 *   their orders, returns, quotes, store credit.
 * - `biz`: the business app. What reaches somebody running the store: a new
 *   order to fulfil, low stock, a vendor application, a payout.
 * - `rider`: the Rider app. A store rider's deliveries: a job assigned to
 *   them, or taken off them.
 *
 * A notification carries no audience field, but its link says it: business
 * notifications open a dashboard (`/admin`, `/vendor`, `/staff`), and nothing
 * else does. That is also why the rule is right for the shopper app: it
 * cannot open a dashboard page, so a notification that leads to one is not
 * its to show. A store owner signed in to their own shopper app is the case
 * this exists for; without it every new order and low-stock alert of the
 * store landed on their phone as a shopper's notification. A rider's link
 * opens a Rider app screen (`/rider/…`), which no other app has either.
 *
 * Web push is not split between shoppers and the store: the website serves
 * both. It has no rider screens, so a rider's notification is not sent to a
 * browser at all (push-notifications.ts).
 */
type NotificationApp = "shop" | "biz" | "rider";

const LOCALE = locales.map((locale) => locale.replace(/[^a-z-]/gi, "")).join("|");

/** A path into a dashboard, with or without the locale in front. */
const DASHBOARD_LINK = new RegExp(`^(?:/(?:${LOCALE}))?/(?:admin|vendor|staff)(?:[/?#]|$)`, "i");

/** A path into the Rider app, with or without the locale in front. */
const RIDER_LINK = new RegExp(`^(?:/(?:${LOCALE}))?/rider(?:[/?#]|$)`, "i");

/** Every link that is not the shopper app's: a dashboard's, or the Rider app's. */
const NOT_SHOP_LINK = new RegExp(`^(?:/(?:${LOCALE}))?/(?:admin|vendor|staff|rider)(?:[/?#]|$)`, "i");

export function notificationAppFor(link: string | null | undefined): NotificationApp {
  if (!link) return "shop";
  if (DASHBOARD_LINK.test(link)) return "biz";
  if (RIDER_LINK.test(link)) return "rider";
  return "shop";
}

/**
 * The MongoDB condition for a shopper's notifications: the same rule as
 * `notificationAppFor`, so the shopper app's list, its unread count and its
 * "mark all read" never touch the store's own notifications or a rider's. A
 * row without a link is a shopper's.
 */
export function shopNotificationCondition(): Record<string, unknown> {
  return { link: { $not: NOT_SHOP_LINK } };
}

/**
 * The MongoDB condition for the store's own notifications: the business
 * app's list, unread count and "mark all read". The other side of
 * `shopNotificationCondition`, by the same rule: between them every
 * notification is exactly one app's.
 */
export function bizNotificationCondition(): Record<string, unknown> {
  return { link: DASHBOARD_LINK };
}

/** The MongoDB condition for a rider's notifications: the Rider app's list. */
export function riderNotificationCondition(): Record<string, unknown> {
  return { link: RIDER_LINK };
}
