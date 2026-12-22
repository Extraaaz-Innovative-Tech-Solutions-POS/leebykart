import "server-only";
import type { PipelineStage } from "mongoose";
import { AffiliatePayout } from "@/models";
import type { AffiliatePayoutStatus } from "@/models/affiliate-payout.model";
import { connectDB } from "@/lib/db";
import { maskPayoutDetails } from "@/lib/affiliate/payout-details";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Every `$lookup` the list and the count share: affiliate, then that affiliate's user (for name/email search and display). */
function joinAffiliateUser(): PipelineStage[] {
  return [
    { $lookup: { from: "affiliates", localField: "affiliateId", foreignField: "_id", as: "affiliate" } },
    { $unwind: { path: "$affiliate", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: "user", localField: "affiliate.userId", foreignField: "_id", as: "user" } },
    { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
  ];
}

export interface AdminAffiliatePayoutListItem {
  _id: string;
  affiliateId: string;
  affiliateName: string;
  affiliateEmail: string;
  currency: string;
  amount: number;
  bonusAmount: number;
  method: string;
  status: AffiliatePayoutStatus;
  periodEnd: string;
  paidAt?: string;
  reference?: string;
  version: number;
  payeeSnapshot?: { method: string; details?: Record<string, string> | string };
}

export interface AdminAffiliatePayoutListQuery {
  page: number;
  limit: number;
  status: string;
  search?: string;
}

export interface AdminAffiliatePayoutListResult {
  items: AdminAffiliatePayoutListItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/**
 * The admin Payouts table's list — one row per `AffiliatePayout`, joined
 * through to the affiliate's user for the name/email the old tab showed as a
 * raw ObjectId. Mirrors `fetchAdminAffiliateCommissionList`'s join shape.
 */
export async function fetchAdminAffiliatePayoutList(
  query: AdminAffiliatePayoutListQuery,
  access: { canManagePayouts?: boolean } = {},
): Promise<AdminAffiliatePayoutListResult> {
  await connectDB();
  const { page, limit, status, search } = query;

  const basePipeline: PipelineStage[] = [];
  if (status && status !== "all") basePipeline.push({ $match: { status } });
  basePipeline.push(...joinAffiliateUser());

  const trimmedSearch = search?.trim();
  if (trimmedSearch) {
    const regex = new RegExp(escapeRegex(trimmedSearch), "i");
    basePipeline.push({ $match: { $or: [{ "user.name": regex }, { "user.email": regex }] } });
  }

  const [countResult] = await AffiliatePayout.aggregate([...basePipeline, { $count: "total" }]);
  const total: number = countResult?.total ?? 0;

  const rows = await AffiliatePayout.aggregate([
    ...basePipeline,
    { $sort: { createdAt: -1 } },
    { $skip: (page - 1) * limit },
    { $limit: limit },
    {
      $project: {
        _id: 1,
        affiliateId: 1,
        currency: 1,
        amount: 1,
        bonusAmount: 1,
        method: 1,
        status: 1,
        periodEnd: 1,
        paidAt: 1,
        reference: 1,
        version: 1,
        payeeSnapshot: 1,
        name: "$user.name",
        email: "$user.email",
      },
    },
  ]);

  const items: AdminAffiliatePayoutListItem[] = rows.map((row) => ({
    _id: String(row._id),
    affiliateId: String(row.affiliateId),
    affiliateName: row.name ?? "",
    affiliateEmail: row.email ?? "",
    currency: row.currency,
    amount: row.amount,
    bonusAmount: row.bonusAmount || 0,
    method: row.method,
    status: row.status,
    periodEnd: new Date(row.periodEnd).toISOString(),
    paidAt: row.paidAt ? new Date(row.paidAt).toISOString() : undefined,
    reference: row.reference,
    version: row.version,
    payeeSnapshot: row.payeeSnapshot ? {
      ...row.payeeSnapshot,
      details: access.canManagePayouts
        ? row.payeeSnapshot.details
        : maskPayoutDetails(row.payeeSnapshot.details),
    } : undefined,
  }));

  return { items, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export interface AdminAffiliatePayoutStats {
  draftCount: number;
  processingCount: number;
  paidLast30DaysAmount: number;
  needsAttentionCount: number;
}

/** Stats strip above the Payouts table — drafts/processing need action, failed+returned is the one count worth flagging. */
export async function fetchAdminAffiliatePayoutStats(): Promise<AdminAffiliatePayoutStats> {
  await connectDB();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [draftCount, processingCount, needsAttentionCount, paidAgg] = await Promise.all([
    AffiliatePayout.countDocuments({ status: "draft" }),
    AffiliatePayout.countDocuments({ status: "processing" }),
    AffiliatePayout.countDocuments({ status: { $in: ["failed", "returned"] } }),
    AffiliatePayout.aggregate([
      { $match: { status: "paid", paidAt: { $gte: since } } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
  ]);

  return {
    draftCount,
    processingCount,
    needsAttentionCount,
    paidLast30DaysAmount: Number(paidAgg[0]?.total) || 0,
  };
}
