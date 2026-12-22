import "server-only";
import { Types, type PipelineStage } from "mongoose";
import { Referral, REFERRAL_FRAUD_DECISION, REFERRAL_STATUS } from "@/models";
import type { ReferralFraudDecision, ReferralStatus } from "@/models/referral.model";
import { connectDB } from "@/lib/db";
import { maskEmail } from "@/lib/referral/referral";

/**
 * The admin Referrals review queue (P2-2): rows the fraud score flagged, or
 * every referral when "Needs review" isn't the filter. Mirrors
 * `lib/affiliate/affiliate-admin-list.ts`'s shape (query/item/result
 * interfaces, the same aggregate-with-$lookup pattern) rather than
 * inventing a new one.
 */

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface AdminReferralListQuery {
  page: number;
  limit: number;
  search?: string;
  /** "all" | "needsReview" | a `ReferralFraudDecision` | a `ReferralStatus`. */
  status: string;
}

export interface AdminReferralListItem {
  _id: string;
  referrerUserId: string;
  referrerName: string;
  referrerEmail: string;
  friendLabel: string;
  orderId: string | null;
  orderNumber: string | null;
  status: ReferralStatus;
  score: number | null;
  signals: string[];
  decision: ReferralFraudDecision | null;
  reviewedAt: string | null;
  note: string | null;
  createdAt: string;
}

export interface AdminReferralListResult {
  items: AdminReferralListItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export async function fetchAdminReferralList(
  query: AdminReferralListQuery,
): Promise<AdminReferralListResult> {
  await connectDB();
  const { page, limit, search, status } = query;

  const basePipeline: PipelineStage[] = [];
  if (status === "needsReview") {
    basePipeline.push({ $match: { "fraud.decision": REFERRAL_FRAUD_DECISION.REVIEW } });
  } else if (status && status !== "all") {
    const asFraudDecision = Object.values(REFERRAL_FRAUD_DECISION).includes(status as ReferralFraudDecision);
    basePipeline.push({
      $match: asFraudDecision ? { "fraud.decision": status } : { status },
    });
  }

  basePipeline.push(
    { $lookup: { from: "user", localField: "referrerUserId", foreignField: "_id", as: "referrer" } },
    { $unwind: { path: "$referrer", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: "user", localField: "refereeUserId", foreignField: "_id", as: "referee" } },
    { $unwind: { path: "$referee", preserveNullAndEmptyArrays: true } },
    { $lookup: { from: "orders", localField: "orderId", foreignField: "_id", as: "order" } },
    { $unwind: { path: "$order", preserveNullAndEmptyArrays: true } },
  );

  const trimmedSearch = search?.trim();
  if (trimmedSearch) {
    const regex = new RegExp(escapeRegex(trimmedSearch), "i");
    basePipeline.push({
      $match: {
        $or: [
          { "referrer.name": regex },
          { "referrer.email": regex },
          { "referee.name": regex },
          { "referee.email": regex },
          { refereeEmailNorm: regex },
          { "order.orderNumber": regex },
        ],
      },
    });
  }

  const [countResult] = await Referral.aggregate([...basePipeline, { $count: "total" }]);
  const total: number = countResult?.total ?? 0;

  const rows = await Referral.aggregate([
    ...basePipeline,
    { $sort: { createdAt: -1 } },
    { $skip: (page - 1) * limit },
    { $limit: limit },
    {
      $project: {
        _id: 1,
        referrerUserId: 1,
        refereeEmailNorm: 1,
        orderId: 1,
        status: 1,
        fraud: 1,
        createdAt: 1,
        referrerName: "$referrer.name",
        referrerEmail: "$referrer.email",
        refereeName: "$referee.name",
        refereeEmail: "$referee.email",
        orderNumber: "$order.orderNumber",
      },
    },
  ]);

  const items: AdminReferralListItem[] = rows.map((row) => ({
    _id: String(row._id),
    referrerUserId: String(row.referrerUserId),
    referrerName: row.referrerName ?? "",
    referrerEmail: row.referrerEmail ?? "",
    friendLabel: row.refereeName ? row.refereeName : maskEmail(row.refereeEmail || row.refereeEmailNorm || ""),
    orderId: row.orderId ? String(row.orderId) : null,
    orderNumber: row.orderNumber ?? null,
    status: row.status,
    score: typeof row.fraud?.score === "number" ? row.fraud.score : null,
    signals: Array.isArray(row.fraud?.signals) ? row.fraud.signals : [],
    decision: row.fraud?.decision ?? null,
    reviewedAt: row.fraud?.reviewedAt ? new Date(row.fraud.reviewedAt).toISOString() : null,
    note: row.fraud?.note ?? null,
    createdAt: new Date(row.createdAt).toISOString(),
  }));

  return { items, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export interface AdminReferralStats {
  thisMonth: number;
  rewarded: number;
  inReview: number;
  denied: number;
}

export async function fetchAdminReferralStats(): Promise<AdminReferralStats> {
  await connectDB();
  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const [thisMonth, rewarded, inReview, denied] = await Promise.all([
    Referral.countDocuments({ createdAt: { $gte: startOfMonth } }),
    Referral.countDocuments({ status: REFERRAL_STATUS.REWARDED }),
    Referral.countDocuments({ "fraud.decision": REFERRAL_FRAUD_DECISION.REVIEW }),
    Referral.countDocuments({
      $or: [{ "fraud.decision": REFERRAL_FRAUD_DECISION.DENY }, { status: REFERRAL_STATUS.REJECTED }],
    }),
  ]);

  return { thisMonth, rewarded, inReview, denied };
}
