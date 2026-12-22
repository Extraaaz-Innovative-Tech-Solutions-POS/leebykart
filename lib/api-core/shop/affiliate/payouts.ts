import {
  AffiliatePayoutHistory,
  AffiliatePayoutHistoryQuery,
} from "@/contracts/mobile/shop/v1/affiliate";
import { LIST_DEFAULT_LIMIT } from "@/contracts/mobile/shop/v1/common";
import { defineRoute } from "@/lib/api-core/registry";
import { connectDB } from "@/lib/db";
import { getStoreCurrency } from "@/lib/intl/server-currency";
import { Affiliate } from "@/models";
import { AffiliatePayout } from "@/models/affiliate-payout.model";
import { toMoney } from "../money";
import { afterTimeCursor, encodeTimeCursor } from "../time-cursor";

/** GET /affiliate/payouts: the caller's own payout history, newest first. */
export const affiliatePayoutsRoute = defineRoute({
  id: "affiliate.payouts.list",
  method: "GET",
  path: "/affiliate/payouts",
  auth: "user",
  cache: { kind: "private" },
  etag: true,
  input: AffiliatePayoutHistoryQuery,
  output: AffiliatePayoutHistory,
  handler: async ({ input, session }) => {
    const limit = input.limit ?? LIST_DEFAULT_LIMIT;
    await connectDB();

    const affiliate = await Affiliate.findOne({ userId: session.user.id }).select("_id").lean();
    if (!affiliate) return { items: [], nextCursor: null };

    const conditions: Record<string, unknown>[] = [{ affiliateId: affiliate._id }];
    if (input.cursor) conditions.push(afterTimeCursor(input.cursor));

    const [rows, currency] = await Promise.all([
      AffiliatePayout.find({ $and: conditions })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .select("currency amount bonusAmount method status paidAt periodEnd createdAt")
        .lean(),
      getStoreCurrency(),
    ]);
    const page = rows.slice(0, limit);

    return {
      items: page.map((row) => ({
        id: String(row._id),
        amount: toMoney(row.amount, row.currency || currency.code),
        ...(row.bonusAmount ? { bonusAmount: toMoney(row.bonusAmount, row.currency || currency.code) } : {}),
        ...(row.method ? { method: row.method } : {}),
        status: row.status,
        ...(row.paidAt ? { paidAt: new Date(row.paidAt).toISOString() } : {}),
        ...(row.periodEnd ? { periodEnd: new Date(row.periodEnd).toISOString() } : {}),
        createdAt: new Date(row.createdAt).toISOString(),
      })),
      nextCursor: rows.length > limit ? encodeTimeCursor(page[page.length - 1]) : null,
    };
  },
});
