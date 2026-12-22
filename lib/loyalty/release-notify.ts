import "server-only";
import type { Types } from "mongoose";
import { CustomerProfile, LoyaltyTransaction, Order } from "@/models";
import { getSettings } from "@/models/settings.model";
import { isLoyaltyOn } from "@/lib/customers/loyalty";
import { formatCurrency } from "@/lib/intl/money";
import { redeemPolicy } from "@/lib/loyalty/redeem";
import {
  hasAnyNotificationChannel,
  normalizeNotificationSettings,
} from "@/lib/notifications/notification-settings";
import { notifyCustomerPointsReleased } from "@/lib/notifications/notifications";

/**
 * Telling customers an order's points can be spent.
 *
 * The release (`releaseOrderLoyaltyPoints`) notes on the order how many points
 * it made spendable (`loyalty.noticePoints`), in the same commit. This reads
 * those notes: one notice per order, naming it, and the note is removed. It runs
 * in the hourly loyalty cron, after the order-rewards run that does the releasing,
 * rather than inside it — that run can release hundreds of orders at once, and a
 * mail for each would use up its minute and starve the affiliate commissions and
 * referral rewards behind it.
 *
 * A note is claimed before the notice goes, as the level-change notifier does: a
 * run that dies after sending tells nobody twice. Notes are cleared without a
 * word while the notice or the whole programme is switched off, so switching
 * either back on does not announce a backlog of old releases.
 */

const QUEUED = { "loyalty.noticePoints": { $exists: true } } as const;

export async function notifyReleasedPoints(
  params: { limit?: number } = {},
): Promise<{ told: number; settled: number }> {
  // The whole document, for the channels and the mail's branding.
  const settings = await getSettings();
  const channels = normalizeNotificationSettings(settings.notifications).customer.loyaltyPointsReleased;
  if (!isLoyaltyOn(settings.orders) || !hasAnyNotificationChannel(channels)) {
    await Order.updateMany(QUEUED, { $unset: { "loyalty.noticePoints": "" } });
    return { told: 0, settled: 0 };
  }

  const policy = redeemPolicy(settings.orders);
  const currency = String(settings.general?.defaultCurrency || "USD").toUpperCase();
  const orders = await Order.find(QUEUED)
    .sort({ "loyalty.releasedAt": 1 })
    .limit(params.limit ?? 300)
    .select("_id orderNumber loyalty.noticePoints")
    .lean<
      Array<{
        _id: Types.ObjectId;
        orderNumber?: string;
        loyalty?: { noticePoints?: number };
      }>
    >();

  let told = 0;
  let settled = 0;
  for (const order of orders) {
    const points = Math.floor(Number(order.loyalty?.noticePoints) || 0);
    // Claimed only if the note is still what was read.
    const claim = await Order.updateOne(
      { _id: order._id, "loyalty.noticePoints": order.loyalty?.noticePoints },
      { $unset: { "loyalty.noticePoints": "" } },
    );
    if (claim.modifiedCount === 0) continue;

    // Points a store does not let anyone spend are not "ready to use".
    if (points <= 0 || !policy.enabled) {
      settled += 1;
      continue;
    }

    // Whoever holds the points now: the ledger row follows them, even when a
    // guest's profile has since been claimed by an account. A guest has no
    // account to tell.
    const row = await LoyaltyTransaction.findOne({ idempotencyKey: `order_release:${order._id}` })
      .select("customerProfileId")
      .lean<{ customerProfileId?: Types.ObjectId } | null>();
    const profile = row?.customerProfileId
      ? await CustomerProfile.findById(row.customerProfileId)
          .select("userId")
          .lean<{ userId?: Types.ObjectId } | null>()
      : null;
    if (!profile?.userId) {
      settled += 1;
      continue;
    }

    await notifyCustomerPointsReleased(
      {
        userId: String(profile.userId),
        points,
        orderNumber: order.orderNumber,
        worth: formatCurrency(points * policy.pointValue, currency),
        key: `loyalty-release:${String(order._id)}`,
      },
      { settings },
    );
    told += 1;
  }
  return { told, settled };
}
