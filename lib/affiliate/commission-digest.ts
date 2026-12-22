import "server-only";
import { Types } from "mongoose";
import { AffiliateCommission } from "@/models/affiliate-commission.model";
import { quantizeToCurrency } from "@/lib/intl/money";

/**
 * The weekly affiliate commission digest (P4-2): approved commissions reach
 * the affiliate as one summary per affiliate and currency, never one
 * notification per order. Mirrors `runScheduledAffiliatePayouts`'s shape
 * (lib/affiliate/payouts.ts) — the business action (claiming rows) always
 * runs; whether it actually notifies anyone is `notifyAffiliateCommissionDigest`'s
 * call, through Settings → Notifications → Affiliates → "Commission digest".
 * Claiming first means a disabled toggle still retires old rows rather than
 * letting them pile up, the same way a notification turned off never
 * backfills once it is turned back on.
 */
export type WeeklyAffiliateCommissionDigestOutcome = {
  affiliatesNotified: number;
  rowsDigested: number;
  stoppedEarly: boolean;
};

type CommissionRow = {
  _id: Types.ObjectId;
  affiliateId: Types.ObjectId;
  currency: string;
  amount: number;
};

type DigestGroup = { ids: Types.ObjectId[]; total: number; count: number };

export async function runWeeklyAffiliateCommissionDigest(
  params: { now?: Date; budgetMs?: number } = {},
): Promise<WeeklyAffiliateCommissionDigestOutcome> {
  const now = params.now ?? new Date();
  const budgetMs = params.budgetMs ?? 45_000;
  const started = Date.now();
  const outcome: WeeklyAffiliateCommissionDigestOutcome = {
    affiliatesNotified: 0,
    rowsDigested: 0,
    stoppedEarly: false,
  };

  const groups = new Map<string, DigestGroup>();
  let lastId: Types.ObjectId | null = null;
  for (;;) {
    if (Date.now() - started > budgetMs) {
      outcome.stoppedEarly = true;
      break;
    }
    const rows: CommissionRow[] = await AffiliateCommission.find({
      status: { $in: ["approved", "paid"] },
      digestedAt: null,
      ...(lastId ? { _id: { $gt: lastId } } : {}),
    })
      .select("_id affiliateId currency amount")
      .sort({ _id: 1 })
      .limit(500)
      .lean<CommissionRow[]>();
    if (!rows.length) break;
    lastId = rows[rows.length - 1]._id;

    for (const row of rows) {
      const key = `${row.affiliateId}:${row.currency}`;
      const group = groups.get(key) ?? { ids: [], total: 0, count: 0 };
      group.ids.push(row._id);
      group.total += Number(row.amount || 0);
      group.count += 1;
      groups.set(key, group);
    }
    if (rows.length < 500) break;
  }

  if (groups.size === 0) return outcome;

  const { notifyAffiliateCommissionDigest } = await import("@/lib/notifications/notifications");
  for (const [key, group] of groups) {
    const [affiliateId, currency] = key.split(":");
    try {
      // Claim before notifying: once marked, a retry of this run (or a
      // failure partway through the loop) never double-counts these rows.
      const claim = await AffiliateCommission.updateMany(
        { _id: { $in: group.ids }, digestedAt: null },
        { $set: { digestedAt: now } },
      );
      if (claim.modifiedCount === 0) continue;
      outcome.rowsDigested += claim.modifiedCount;

      const sent = await notifyAffiliateCommissionDigest({
        affiliateId,
        currency,
        amount: quantizeToCurrency(group.total, currency),
        orderCount: group.count,
        at: now,
      });
      if (sent) outcome.affiliatesNotified += 1;
    } catch (error) {
      console.error(`Weekly affiliate commission digest failed for affiliate ${affiliateId}:`, error);
    }
  }

  return outcome;
}
