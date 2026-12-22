import "server-only";
import { Types, type PipelineStage } from "mongoose";
import { Affiliate, AffiliateClick, Order, TrackingCode } from "@/models";
import type { AffiliateGroup, AffiliateStatus } from "@/models/affiliate.model";
import { connectDB } from "@/lib/db";
import { decodeAffiliateChannel } from "@/lib/affiliate/applications";
import { AFFILIATE_COUNTED_ORDER_MATCH } from "@/lib/affiliate/counted-orders";
import {
  getAffiliateCommissionTotalsByAffiliate,
  getStoreWideAffiliateCommissionStats,
} from "./commission-stats";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toObjectIds(ids: string[]): Types.ObjectId[] {
  return ids.map((id) => new Types.ObjectId(id));
}

/** Every tracking code an affiliate owns, plus which one is "the" code shown in lists (`isMain`, P1-1). */
async function codesByAffiliate(
  affiliateIds: string[],
): Promise<{ main: Map<string, string>; codeIdToAffiliate: Map<string, string> }> {
  const main = new Map<string, string>();
  const codeIdToAffiliate = new Map<string, string>();
  if (affiliateIds.length === 0) return { main, codeIdToAffiliate };

  const docs = await TrackingCode.find({
    affiliateId: { $in: toObjectIds(affiliateIds) },
    program: "affiliate",
  })
    .sort({ createdAt: 1 })
    .lean();

  for (const doc of docs) {
    const affiliateId = String(doc.affiliateId);
    codeIdToAffiliate.set(String(doc._id), affiliateId);
    if (doc.isMain || !main.has(affiliateId)) main.set(affiliateId, doc.code);
  }
  return { main, codeIdToAffiliate };
}

async function clicksLast30dByAffiliate(
  codeIdToAffiliate: Map<string, string>,
): Promise<Map<string, number>> {
  const codeIds = [...codeIdToAffiliate.keys()];
  const totals = new Map<string, number>();
  if (codeIds.length === 0) return totals;

  const rows = await AffiliateClick.aggregate([
    {
      $match: {
        trackingCodeId: { $in: toObjectIds(codeIds) },
        createdAt: { $gte: new Date(Date.now() - THIRTY_DAYS_MS) },
        isBot: { $ne: true },
      },
    },
    { $group: { _id: "$trackingCodeId", count: { $sum: 1 } } },
  ]);

  for (const row of rows) {
    const affiliateId = codeIdToAffiliate.get(String(row._id));
    if (!affiliateId) continue;
    totals.set(affiliateId, (totals.get(affiliateId) ?? 0) + (Number(row.count) || 0));
  }
  return totals;
}

async function ordersCountByAffiliate(affiliateIds: string[]): Promise<Map<string, number>> {
  if (affiliateIds.length === 0) return new Map();
  const rows = await Order.aggregate([
    {
      $match: {
        "attribution.affiliateId": { $in: toObjectIds(affiliateIds) },
        ...AFFILIATE_COUNTED_ORDER_MATCH,
      },
    },
    { $group: { _id: "$attribution.affiliateId", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), Number(row.count) || 0]));
}

export interface AdminAffiliateListQuery {
  page: number;
  limit: number;
  search?: string;
  status: string;
}

export interface AdminAffiliateListItem {
  _id: string;
  userId: string;
  name: string;
  email: string;
  code: string | null;
  status: AffiliateStatus;
  group: AffiliateGroup;
  customRate: number | null;
  clicks30d: number;
  orders: number;
  pending: number;
  approved: number;
  paid: number;
  joinedAt: string;
}

export interface AdminAffiliateListResult {
  items: AdminAffiliateListItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/**
 * The Affiliates table: every affiliate regardless of status, with its
 * running numbers. Click and order counts come straight from `TrackingCode`
 * / `AffiliateClick` / `Order.attribution` (live since P0-1/P0-2); the
 * commission columns read as zero until P1-2 integrates
 * (`lib/affiliate/commission-stats.ts`).
 */
export async function fetchAdminAffiliateList(
  query: AdminAffiliateListQuery,
): Promise<AdminAffiliateListResult> {
  await connectDB();
  const { page, limit, search, status } = query;

  const basePipeline: PipelineStage[] = [];
  if (status && status !== "all") basePipeline.push({ $match: { status } });
  basePipeline.push(
    {
      $lookup: {
        from: "user",
        localField: "userId",
        foreignField: "_id",
        as: "user",
      },
    },
    { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
  );

  const trimmedSearch = search?.trim();
  if (trimmedSearch) {
    const regex = new RegExp(escapeRegex(trimmedSearch), "i");
    basePipeline.push({ $match: { $or: [{ "user.name": regex }, { "user.email": regex }] } });
  }

  const [countResult] = await Affiliate.aggregate([...basePipeline, { $count: "total" }]);
  const total: number = countResult?.total ?? 0;

  const rows = await Affiliate.aggregate([
    ...basePipeline,
    { $sort: { createdAt: -1 } },
    { $skip: (page - 1) * limit },
    { $limit: limit },
    {
      $project: {
        _id: 1,
        userId: 1,
        status: 1,
        group: 1,
        customRate: 1,
        createdAt: 1,
        name: "$user.name",
        email: "$user.email",
      },
    },
  ]);

  const affiliateIds = rows.map((row) => String(row._id));
  const [{ main, codeIdToAffiliate }, commissionTotals, orderCounts] = await Promise.all([
    codesByAffiliate(affiliateIds),
    getAffiliateCommissionTotalsByAffiliate(affiliateIds),
    ordersCountByAffiliate(affiliateIds),
  ]);
  const clickCounts = await clicksLast30dByAffiliate(codeIdToAffiliate);

  const items: AdminAffiliateListItem[] = rows.map((row) => {
    const id = String(row._id);
    const totals = commissionTotals.get(id) ?? { pending: 0, approved: 0, paid: 0 };
    return {
      _id: id,
      userId: String(row.userId),
      name: row.name ?? "",
      email: row.email ?? "",
      code: main.get(id) ?? null,
      status: row.status,
      group: row.group,
      customRate: row.customRate ?? null,
      clicks30d: clickCounts.get(id) ?? 0,
      orders: orderCounts.get(id) ?? 0,
      pending: totals.pending,
      approved: totals.approved,
      paid: totals.paid,
      joinedAt: new Date(row.createdAt).toISOString(),
    };
  });

  return { items, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export interface AdminAffiliateStats {
  activeAffiliates: number;
  pendingApplications: number;
  pendingCommissionAmount: number;
  approvedUnpaidAmount: number;
  paidLast30DaysAmount: number;
}

export async function fetchAdminAffiliateStats(): Promise<AdminAffiliateStats> {
  await connectDB();
  const [activeAffiliates, pendingApplications, commissionStats] = await Promise.all([
    Affiliate.countDocuments({ status: "approved" }),
    Affiliate.countDocuments({ status: "pending" }),
    getStoreWideAffiliateCommissionStats(),
  ]);
  return {
    activeAffiliates,
    pendingApplications,
    pendingCommissionAmount: commissionStats.pendingAmount,
    approvedUnpaidAmount: commissionStats.approvedUnpaidAmount,
    paidLast30DaysAmount: commissionStats.paidLast30DaysAmount,
  };
}

export interface AdminAffiliateApplicationItem {
  _id: string;
  userId: string;
  name: string;
  email: string;
  status: AffiliateStatus;
  application: {
    website?: string;
    /** Decoded from `IAffiliateApplication.channels`'s `"type|url"` strings (P1-1). */
    channels: { type: string; url: string }[];
    plan?: string;
    country?: string;
    termsVersion?: string;
    acceptedAt?: string;
  };
  review: { by?: string; at?: string; note?: string };
  createdAt: string;
}

export interface AdminAffiliateApplicationListResult {
  items: AdminAffiliateApplicationItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const APPLICATION_REVIEW_STATUSES = ["pending", "rejected"] as const;

/**
 * The Applications review queue: affiliates still waiting on a decision, or
 * already turned down (so a reviewer can see what they said no to). Approved
 * affiliates move to the Affiliates tab, not here.
 */
export async function fetchAdminAffiliateApplications(query: {
  page: number;
  limit: number;
  search?: string;
  status?: string;
}): Promise<AdminAffiliateApplicationListResult> {
  await connectDB();
  const { page, limit, search } = query;
  const status =
    query.status && query.status !== "all" ? query.status : undefined;

  const basePipeline: PipelineStage[] = [
    { $match: { status: status ?? { $in: APPLICATION_REVIEW_STATUSES } } },
    {
      $lookup: { from: "user", localField: "userId", foreignField: "_id", as: "user" },
    },
    { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
  ];

  const trimmedSearch = search?.trim();
  if (trimmedSearch) {
    const regex = new RegExp(escapeRegex(trimmedSearch), "i");
    basePipeline.push({ $match: { $or: [{ "user.name": regex }, { "user.email": regex }] } });
  }

  const [countResult] = await Affiliate.aggregate([...basePipeline, { $count: "total" }]);
  const total: number = countResult?.total ?? 0;

  const rows = await Affiliate.aggregate([
    ...basePipeline,
    { $sort: { createdAt: -1 } },
    { $skip: (page - 1) * limit },
    { $limit: limit },
    {
      $project: {
        _id: 1,
        userId: 1,
        status: 1,
        application: 1,
        review: 1,
        createdAt: 1,
        name: "$user.name",
        email: "$user.email",
      },
    },
  ]);

  const items: AdminAffiliateApplicationItem[] = rows.map((row) => ({
    _id: String(row._id),
    userId: String(row.userId),
    name: row.name ?? "",
    email: row.email ?? "",
    status: row.status,
    application: {
      website: row.application?.website,
      channels: (row.application?.channels ?? []).map(decodeAffiliateChannel),
      plan: row.application?.plan,
      country: row.application?.country,
      termsVersion: row.application?.termsVersion,
      acceptedAt: row.application?.acceptedAt
        ? new Date(row.application.acceptedAt).toISOString()
        : undefined,
    },
    review: {
      by: row.review?.by ? String(row.review.by) : undefined,
      at: row.review?.at ? new Date(row.review.at).toISOString() : undefined,
      note: row.review?.note,
    },
    createdAt: new Date(row.createdAt).toISOString(),
  }));

  return { items, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

/**
 * Approved affiliates, for the Commissions tab's affiliate filter. A plain
 * list rather than a search-as-you-type picker — fine for the store sizes
 * this screen is built for; revisit if a store ever runs thousands of
 * affiliates.
 */
export async function fetchAffiliateFilterOptions(): Promise<{ label: string; value: string }[]> {
  await connectDB();
  const rows = await Affiliate.aggregate([
    { $match: { status: "approved" } },
    { $lookup: { from: "user", localField: "userId", foreignField: "_id", as: "user" } },
    { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
    { $project: { _id: 1, name: "$user.name", email: "$user.email" } },
    { $sort: { name: 1 } },
    { $limit: 200 },
  ]);
  return rows.map((row) => ({
    value: String(row._id),
    label: row.name || row.email || String(row._id),
  }));
}
