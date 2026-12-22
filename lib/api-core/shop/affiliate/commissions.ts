import {
  AffiliateCommissionHistory,
  AffiliateCommissionHistoryQuery,
} from "@/contracts/mobile/shop/v1/affiliate";
import { LIST_DEFAULT_LIMIT } from "@/contracts/mobile/shop/v1/common";
import { defineRoute } from "@/lib/api-core/registry";
import { connectDB } from "@/lib/db";
import { getStoreCurrency } from "@/lib/intl/server-currency";
import { Affiliate, AffiliateCommission } from "@/models";
import { toMoney } from "../money";
import { afterTimeCursor, encodeTimeCursor } from "../time-cursor";

/**
 * GET /affiliate/commissions: the caller's own commission rows, newest
 * first. Never a buyer's name, email or address, and never the order's full
 * id — the same restraint the website's affiliate dashboard already keeps,
 * because the order belongs to a shopper, not to the affiliate reading it.
 */
export const affiliateCommissionsRoute = defineRoute({
  id: "affiliate.commissions.list",
  method: "GET",
  path: "/affiliate/commissions",
  auth: "user",
  cache: { kind: "private" },
  etag: true,
  input: AffiliateCommissionHistoryQuery,
  output: AffiliateCommissionHistory,
  handler: async ({ input, session }) => {
    const limit = input.limit ?? LIST_DEFAULT_LIMIT;
    await connectDB();

    const affiliate = await Affiliate.findOne({ userId: session.user.id }).select("_id").lean();
    if (!affiliate) return { items: [], nextCursor: null };

    const conditions: Record<string, unknown>[] = [{ affiliateId: affiliate._id }];
    if (input.cursor) conditions.push(afterTimeCursor(input.cursor));

    const [rows, currency] = await Promise.all([
      AffiliateCommission.find({ $and: conditions })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .select("orderId currency amount postedAmount status holdUntil createdAt")
        .lean(),
      getStoreCurrency(),
    ]);
    const page = rows.slice(0, limit);

    return {
      items: page.map((row) => ({
        id: String(row._id),
        orderLast4: String(row.orderId).slice(-4),
        amount: toMoney(row.postedAmount ?? row.amount, row.currency || currency.code),
        status: row.status,
        ...(row.holdUntil ? { holdUntil: new Date(row.holdUntil).toISOString() } : {}),
        createdAt: new Date(row.createdAt).toISOString(),
      })),
      nextCursor: rows.length > limit ? encodeTimeCursor(page[page.length - 1]) : null,
    };
  },
});
