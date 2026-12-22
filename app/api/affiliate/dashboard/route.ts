import * as z from "zod";
import { Affiliate, AffiliateClick, Order, TrackingCode } from "@/models";
import { connectDB } from "@/lib/db";
import { withApi } from "@/lib/api/handler";
import { validateQuery } from "@/lib/api/validate";
import { successResponse } from "@/lib/api/response";
import { getStoreCurrency } from "@/lib/intl/server-currency";
import { AFFILIATE_COUNTED_ORDER_MATCH } from "@/lib/affiliate/counted-orders";
import {
  getAffiliateCommissionRowsForAffiliate,
  getAffiliateCommissionTotalsByAffiliate,
} from "@/lib/affiliate/commission-stats";

const WindowSchema = z.object({
  window: z.enum(["30d", "90d", "all"]).default("30d"),
});

const WINDOW_DAYS: Record<"30d" | "90d", number> = { "30d": 30, "90d": 90 };

/** How many of the latest commissions the page can list. */
const COMMISSION_LIST_LIMIT = 50;

/**
 * A click is only kept this long (the TTL index on `AffiliateClick`), so no
 * window can show more clicks than the last 90 days hold. A conversion rate
 * over a longer stretch would divide a lifetime of orders by three months of
 * clicks.
 */
const CLICK_RETENTION_DAYS = 90;

/**
 * GET /api/affiliate/dashboard?window=30d|90d|all
 *
 * `window` sets the span of clicks, orders and conversion only. Pending,
 * approved and paid are the affiliate's whole history, and so is the list of
 * their latest commissions — a page that put a time switch beside them would
 * otherwise show a month of clicks next to a lifetime of money.
 *
 * The signed-in affiliate's own numbers only — resolved from the session,
 * never from a param, so one affiliate can never read another's rows. Never
 * returns a buyer's name, email or address; `orderLast4` is the only order
 * identifier, and only its last 4 characters.
 */
export const GET = withApi(
  { auth: "user", rateLimit: { action: "affiliate:dashboard", preset: "lenient" } },
  async ({ request, session }) => {
    const { window } = validateQuery(request, WindowSchema);

    await connectDB();
    const affiliate = await Affiliate.findOne({ userId: session.user.id })
      .select("_id status")
      .lean();

    if (!affiliate) {
      const currency = await getStoreCurrency();
      return successResponse({
        hasAffiliate: false,
        currency: currency.code,
        pending: 0,
        approved: 0,
        paid: 0,
        clicks: 0,
        orders: 0,
        conversionRate: 0,
        commissions: [],
      });
    }

    const affiliateId = String(affiliate._id);
    const now = Date.now();
    const since = window === "all" ? undefined : new Date(now - WINDOW_DAYS[window] * 24 * 60 * 60 * 1000);
    const clickRetentionStart = new Date(now - CLICK_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    // Orders over the same stretch the clicks cover, when the window is longer than they last.
    const countsOrdersBeyondClicks = !since || since < clickRetentionStart;

    const codes = await TrackingCode.find({ affiliateId: affiliate._id, program: "affiliate" })
      .select("_id")
      .lean();
    const codeIds = codes.map((code) => code._id);

    const clickMatch: Record<string, unknown> = { trackingCodeId: { $in: codeIds }, isBot: { $ne: true } };
    if (since) clickMatch.createdAt = { $gte: since };
    const orderMatch: Record<string, unknown> = {
      "attribution.affiliateId": affiliate._id,
      ...AFFILIATE_COUNTED_ORDER_MATCH,
    };
    if (since) orderMatch.createdAt = { $gte: since };

    const [clicks, orders, ordersInClickSpan, totals, commissionRows, currency] = await Promise.all([
      codeIds.length ? AffiliateClick.countDocuments(clickMatch) : 0,
      Order.countDocuments(orderMatch),
      countsOrdersBeyondClicks
        ? Order.countDocuments({ ...orderMatch, createdAt: { $gte: clickRetentionStart } })
        : null,
      getAffiliateCommissionTotalsByAffiliate([affiliateId]),
      getAffiliateCommissionRowsForAffiliate(affiliateId, { limit: COMMISSION_LIST_LIMIT }),
      getStoreCurrency(),
    ]);

    const amounts = totals.get(affiliateId) ?? { pending: 0, approved: 0, paid: 0 };
    const conversionRate = clicks > 0 ? (ordersInClickSpan ?? orders) / clicks : 0;

    return successResponse({
      hasAffiliate: true,
      status: affiliate.status,
      currency: currency.code,
      pending: amounts.pending,
      approved: amounts.approved,
      paid: amounts.paid,
      clicks,
      orders,
      conversionRate,
      commissions: commissionRows.map((row) => ({
        orderLast4: row.orderId.slice(-4),
        date: row.createdAt,
        amount: row.amount,
        currency: row.currency,
        status: row.status,
        holdUntil: row.holdUntil ?? null,
      })),
    });
  },
);
