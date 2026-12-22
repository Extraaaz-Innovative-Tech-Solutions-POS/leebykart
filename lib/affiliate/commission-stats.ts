import "server-only";
import { Types } from "mongoose";
import { roundMoney } from "@/lib/intl/money";
import { getStoreCurrency } from "@/lib/intl/server-currency";

/**
 * Reads `AffiliateCommission` (P1-2) without a compile-time dependency on it.
 *
 * P1-3 ships admin screens and the affiliate dashboard before the commission
 * engine necessarily exists in this worktree — every number sourced from
 * here reads as zero (and every list as empty) until P1-2 integrates and
 * `@/models` actually exports `AffiliateCommission`. Nothing here needs to
 * change when that happens: the next call simply finds the model and starts
 * aggregating for real.
 */

export interface AffiliateCommissionTotals {
  pending: number;
  approved: number;
  paid: number;
}

export interface AffiliateCommissionRow {
  _id: string;
  orderId: string;
  subOrderId?: string;
  vendorId?: string;
  book?: string;
  currency: string;
  baseAmount: number;
  rate: number;
  amount: number;
  status: string;
  holdUntil?: string;
  createdAt: string;
}

interface LooseCommissionModel {
  aggregate: (pipeline: unknown[]) => Promise<Array<Record<string, unknown>>>;
  find: (filter: Record<string, unknown>) => {
    sort: (spec: Record<string, 1 | -1>) => {
      limit: (n: number) => { lean: () => Promise<Array<Record<string, unknown>>> };
      lean: () => Promise<Array<Record<string, unknown>>>;
    };
    lean: () => Promise<Array<Record<string, unknown>>>;
  };
}

let warnedMissing = false;

async function getAffiliateCommissionModel(): Promise<LooseCommissionModel | undefined> {
  const models = (await import("@/models")) as Record<string, unknown>;
  const model = models.AffiliateCommission as LooseCommissionModel | undefined;
  if (!model && !warnedMissing && process.env.NODE_ENV !== "production") {
    warnedMissing = true;
    // eslint-disable-next-line no-console
    console.warn(
      "[affiliate] AffiliateCommission model not found — P1-2 has not integrated yet; commission figures read as zero.",
    );
  }
  return model;
}

function emptyTotals(ids: string[]): Map<string, AffiliateCommissionTotals> {
  return new Map(ids.map((id) => [id, { pending: 0, approved: 0, paid: 0 }]));
}

/**
 * What a commission row stands for. A pending or reversed row was never posted
 * to the ledger, so its `postedAmount` is 0 and says nothing — its `amount`
 * (what it will be, or would have been) is the figure. Once approved, the
 * ledger's own `postedAmount` is the one that counts.
 */
/**
 * The rate a row earned: the platform's base plus the vendor-funded extra, the
 * same sum the admin Commissions table shows. `vendorRate` is `0`, not absent,
 * on a row without an extra, so `vendorRate ?? platformRate` read 0%.
 */
function commissionRowRate(raw: Record<string, unknown>): number {
  return roundMoney((Number(raw.platformRate) || 0) + (Number(raw.vendorRate) || 0));
}

function commissionRowAmount(raw: Record<string, unknown>): number {
  const status = String(raw.status ?? "pending");
  if (status === "pending" || status === "reversed") return Number(raw.amount) || 0;
  return Number(raw.postedAmount ?? raw.amount) || 0;
}

/**
 * Per-affiliate pending/approved/paid totals, for the affiliate's own page, the
 * app, the Affiliates table and the detail page. Pending is summed from
 * `amount` (a pending row has posted nothing yet); approved and paid from what
 * the ledger was told.
 */
export async function getAffiliateCommissionTotalsByAffiliate(
  affiliateIds: string[],
  currency?: string,
): Promise<Map<string, AffiliateCommissionTotals>> {
  if (affiliateIds.length === 0) return new Map();
  const model = await getAffiliateCommissionModel();
  if (!model) return emptyTotals(affiliateIds);
  const wantedCurrency = (currency ?? (await getStoreCurrency()).code).toUpperCase();

  const rows = await model.aggregate([
    { $match: { affiliateId: { $in: affiliateIds.map((id) => new Types.ObjectId(id)) }, currency: wantedCurrency } },
    {
      $group: {
        _id: { affiliateId: "$affiliateId", status: "$status" },
        amount: { $sum: "$amount" },
        posted: { $sum: { $ifNull: ["$postedAmount", "$amount"] } },
      },
    },
  ]);

  const totals = emptyTotals(affiliateIds);
  for (const row of rows) {
    const key = row._id as { affiliateId: Types.ObjectId; status: string };
    const bucket = totals.get(String(key.affiliateId));
    if (!bucket) continue;
    if (key.status === "pending") bucket.pending += Number(row.amount) || 0;
    else if (key.status === "approved") bucket.approved += Number(row.posted) || 0;
    else if (key.status === "paid") bucket.paid += Number(row.posted) || 0;
  }
  return totals;
}

/** Store-wide totals for the Affiliates stats strip, in the store's default currency. */
export async function getStoreWideAffiliateCommissionStats(): Promise<{
  pendingAmount: number;
  approvedUnpaidAmount: number;
  paidLast30DaysAmount: number;
}> {
  const model = await getAffiliateCommissionModel();
  if (!model) {
    return { pendingAmount: 0, approvedUnpaidAmount: 0, paidLast30DaysAmount: 0 };
  }

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const currency = (await getStoreCurrency()).code;
  const rows = await model.aggregate([
    { $match: { currency } },
    {
      $facet: {
        pending: [
          { $match: { status: "pending" } },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ],
        approved: [
          { $match: { status: "approved" } },
          { $group: { _id: null, total: { $sum: "$postedAmount" } } },
        ],
        paidRecent: [
          { $match: { status: "paid", updatedAt: { $gte: since } } },
          { $group: { _id: null, total: { $sum: "$postedAmount" } } },
        ],
      },
    },
  ]);

  const facet = (rows[0] ?? {}) as Record<string, Array<{ total?: number }>>;
  return {
    pendingAmount: Number(facet.pending?.[0]?.total) || 0,
    approvedUnpaidAmount: Number(facet.approved?.[0]?.total) || 0,
    paidLast30DaysAmount: Number(facet.paidRecent?.[0]?.total) || 0,
  };
}

/** Every commission row an order produced, for the admin order detail page. */
export async function getAffiliateCommissionRowsForOrder(
  orderId: string,
): Promise<AffiliateCommissionRow[]> {
  const model = await getAffiliateCommissionModel();
  if (!model) return [];

  const docs = await model.find({ orderId: new Types.ObjectId(orderId) }).lean();
  return docs.map((doc) => {
    const raw = doc as Record<string, unknown>;
    return {
      _id: String(raw._id),
      orderId: String(raw.orderId),
      subOrderId: raw.subOrderId ? String(raw.subOrderId) : undefined,
      vendorId: raw.vendorId ? String(raw.vendorId) : undefined,
      book: raw.book ? String(raw.book) : undefined,
      currency: String(raw.currency ?? ""),
      baseAmount: Number(raw.baseAmount) || 0,
      rate: commissionRowRate(raw),
      amount: commissionRowAmount(raw),
      status: String(raw.status ?? "pending"),
      holdUntil: raw.holdUntil ? new Date(raw.holdUntil as string).toISOString() : undefined,
      createdAt: raw.createdAt ? new Date(raw.createdAt as string).toISOString() : new Date(0).toISOString(),
    };
  });
}

/** An affiliate's own recent commissions — buyer data is never read or returned here. */
export async function getAffiliateCommissionRowsForAffiliate(
  affiliateId: string,
  options: { since?: Date; limit?: number } = {},
): Promise<AffiliateCommissionRow[]> {
  const model = await getAffiliateCommissionModel();
  if (!model) return [];

  const filter: Record<string, unknown> = { affiliateId: new Types.ObjectId(affiliateId) };
  if (options.since) filter.createdAt = { $gte: options.since };

  const docs = await model
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(options.limit ?? 50)
    .lean();
  return docs.map((doc) => {
    const raw = doc as Record<string, unknown>;
    return {
      _id: String(raw._id),
      orderId: String(raw.orderId),
      subOrderId: raw.subOrderId ? String(raw.subOrderId) : undefined,
      vendorId: raw.vendorId ? String(raw.vendorId) : undefined,
      book: raw.book ? String(raw.book) : undefined,
      currency: String(raw.currency ?? ""),
      baseAmount: Number(raw.baseAmount) || 0,
      rate: commissionRowRate(raw),
      amount: commissionRowAmount(raw),
      status: String(raw.status ?? "pending"),
      holdUntil: raw.holdUntil ? new Date(raw.holdUntil as string).toISOString() : undefined,
      createdAt: raw.createdAt ? new Date(raw.createdAt as string).toISOString() : new Date(0).toISOString(),
    };
  });
}
