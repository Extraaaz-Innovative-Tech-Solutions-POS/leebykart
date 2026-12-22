import "server-only";
import { Types } from "mongoose";
import { AffiliateClick, Order } from "@/models";
import { AFFILIATE_COUNTED_ORDER_MATCH } from "@/lib/affiliate/counted-orders";

/**
 * How far back a campaign code's numbers reach. A click is only kept 90 days
 * (the TTL index on `AffiliateClick`), so nothing older exists to be counted;
 * orders are cut at the same date so a row's two numbers describe one span.
 */
export const AFFILIATE_CODE_STATS_DAYS = 90;

export interface AffiliateCodeStats {
  clicks: number;
  orders: number;
}

/**
 * Per code: the human clicks it logged and the orders credited to it in the
 * last {@link AFFILIATE_CODE_STATS_DAYS} days. Counted the way the dashboard
 * counts (bots out, an order counts once credited to the affiliate), so a
 * code's numbers can never add up to more than the dashboard's.
 *
 * Every id asked for is in the answer, zeros included — a code with no
 * traffic reads as 0 and 0, not as missing.
 */
export async function getAffiliateCodeStats(
  affiliateId: string | Types.ObjectId,
  codeIds: Array<string | Types.ObjectId>,
  now: Date = new Date(),
): Promise<Map<string, AffiliateCodeStats>> {
  const stats = new Map<string, AffiliateCodeStats>(
    codeIds.map((id) => [String(id), { clicks: 0, orders: 0 }]),
  );
  if (codeIds.length === 0) return stats;

  const since = new Date(now.getTime() - AFFILIATE_CODE_STATS_DAYS * 24 * 60 * 60 * 1000);
  const ids = codeIds.map((id) => new Types.ObjectId(String(id)));

  const [clickRows, orderRows] = await Promise.all([
    AffiliateClick.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { trackingCodeId: { $in: ids }, isBot: { $ne: true }, createdAt: { $gte: since } } },
      { $group: { _id: "$trackingCodeId", count: { $sum: 1 } } },
    ]),
    Order.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          "attribution.affiliateId": new Types.ObjectId(String(affiliateId)),
          "attribution.trackingCodeId": { $in: ids },
          ...AFFILIATE_COUNTED_ORDER_MATCH,
          createdAt: { $gte: since },
        },
      },
      { $group: { _id: "$attribution.trackingCodeId", count: { $sum: 1 } } },
    ]),
  ]);

  for (const row of clickRows) {
    const entry = stats.get(String(row._id));
    if (entry) entry.clicks = row.count;
  }
  for (const row of orderRows) {
    const entry = stats.get(String(row._id));
    if (entry) entry.orders = row.count;
  }
  return stats;
}
