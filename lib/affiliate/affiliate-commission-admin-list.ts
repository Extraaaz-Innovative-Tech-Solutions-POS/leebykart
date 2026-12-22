import "server-only";
import { Types } from "mongoose";
import { connectDB } from "@/lib/db";
import { resolveDateFilter } from "@/lib/date-filter";
import { roundMoney } from "@/lib/intl/money";

/**
 * The Commissions table's data, shared by the admin tab and (P3-2) the
 * vendor's own view of their commissions. Reads `AffiliateCommission`
 * (P1-2) the same soft way as `lib/affiliate/commission-stats.ts`: until
 * that model exists in `@/models`, every query returns an empty page with
 * `engineAvailable: false` rather than throwing, so this screen ships before
 * the engine does and starts working the moment it lands — nothing here
 * needs to change.
 *
 * NOT YET RUN AGAINST A REAL `AffiliateCommission` COLLECTION: the pipeline
 * below is written from the spec's documented field names
 * (affiliateId, orderId, subOrderId, vendorId, baseAmount, platformRate,
 * vendorRate, amount, postedAmount, status, holdUntil) and must be verified
 * once P1-2 integrates.
 */

interface LooseCommissionModel {
  aggregate: (pipeline: unknown[]) => Promise<Array<Record<string, unknown>>>;
}

async function getModel(): Promise<LooseCommissionModel | undefined> {
  const models = (await import("@/models")) as Record<string, unknown>;
  return models.AffiliateCommission as LooseCommissionModel | undefined;
}

export interface AdminCommissionListQuery {
  page: number;
  limit: number;
  status?: string;
  affiliateId?: string;
  /** A named period or a picked day range, as `lib/date-filter.ts` reads it. */
  date?: string;
}

export interface AdminCommissionListItem {
  _id: string;
  orderId: string;
  orderNumber: string;
  affiliateId: string;
  affiliateName: string;
  /** The affiliate's own tracking code (P3-2) — what the vendor area shows instead of a name/email. */
  affiliateCode?: string;
  vendorId?: string;
  vendorName?: string;
  baseAmount: number;
  rate: number;
  amount: number;
  currency: string;
  status: string;
  holdUntil?: string;
  createdAt: string;
}

export interface AdminCommissionListResult {
  items: AdminCommissionListItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  /** False while P1-2 has not integrated — the screen says so instead of "no results". */
  engineAvailable: boolean;
}

/**
 * `scope.affiliateId` restricts the query for the (future) vendor/affiliate
 * view; the admin tab omits it and sees every affiliate's rows.
 *
 * `scope.vendorId` (P3-2) is the vendor's own Report on `/vendor/affiliates`:
 * only this vendor's own consignments' rows, and never the affiliate's real
 * name/email — `affiliateCode` (the affiliate's own tracking code) is
 * returned instead, the vendor never sees payout details of any kind
 * (nothing here exposes one regardless of scope).
 */
export async function fetchAdminAffiliateCommissionList(
  query: AdminCommissionListQuery,
  scope?: { affiliateId?: string; vendorId?: string },
): Promise<AdminCommissionListResult> {
  await connectDB();
  const model = await getModel();
  if (!model) {
    return {
      items: [],
      page: query.page,
      limit: query.limit,
      total: 0,
      totalPages: 1,
      engineAvailable: false,
    };
  }

  const match: Record<string, unknown> = {};
  const affiliateFilter = scope?.affiliateId ?? query.affiliateId;
  if (affiliateFilter) match.affiliateId = new Types.ObjectId(affiliateFilter);
  if (scope?.vendorId) match.vendorId = new Types.ObjectId(scope.vendorId);
  if (query.status && query.status !== "all") match.status = query.status;
  const range = resolveDateFilter(query.date);
  if (range) match.createdAt = { $gte: range.from, $lte: range.to };

  const basePipeline: Record<string, unknown>[] = [
    { $match: match },
    {
      $lookup: {
        from: "orders",
        localField: "orderId",
        foreignField: "_id",
        as: "order",
      },
    },
    { $unwind: { path: "$order", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "affiliates",
        localField: "affiliateId",
        foreignField: "_id",
        as: "affiliate",
      },
    },
    { $unwind: { path: "$affiliate", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "user",
        localField: "affiliate.userId",
        foreignField: "_id",
        as: "affiliateUser",
      },
    },
    { $unwind: { path: "$affiliateUser", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "vendors",
        localField: "vendorId",
        foreignField: "_id",
        as: "vendor",
      },
    },
    { $unwind: { path: "$vendor", preserveNullAndEmptyArrays: true } },
  ];

  const [countResult] = await model.aggregate([...basePipeline, { $count: "total" }]);
  const total = Number(countResult?.total) || 0;

  const rows = await model.aggregate([
    ...basePipeline,
    { $sort: { createdAt: -1 } },
    { $skip: (query.page - 1) * query.limit },
    { $limit: query.limit },
    {
      $project: {
        _id: 1,
        orderId: 1,
        orderNumber: "$order.orderNumber",
        affiliateId: 1,
        // Never projected at all when scoped to a vendor — the vendor's own
        // Report shows the affiliate's tracking code (added below from
        // `TrackingCode`, after this aggregation), never a name or email.
        ...(scope?.vendorId ? {} : { affiliateName: "$affiliateUser.name" }),
        vendorId: 1,
        vendorName: "$vendor.storeName",
        baseAmount: 1,
        platformRate: 1,
        vendorRate: 1,
        amount: 1,
        currency: 1,
        status: 1,
        holdUntil: 1,
        createdAt: 1,
      },
    },
  ]);

  const items: AdminCommissionListItem[] = rows.map((row) => ({
    _id: String(row._id),
    orderId: String(row.orderId),
    orderNumber: String(row.orderNumber ?? ""),
    affiliateId: String(row.affiliateId),
    affiliateName: String(row.affiliateName ?? ""),
    vendorId: row.vendorId ? String(row.vendorId) : undefined,
    vendorName: row.vendorName ? String(row.vendorName) : undefined,
    baseAmount: Number(row.baseAmount) || 0,
    // The row's TOTAL weighted rate — platform's own plus, from P3-2, the
    // vendor-funded share — matching `amount` being their sum. A `??` here
    // (as this read briefly out to be) is wrong the moment `vendorRate` is
    // genuinely `0` rather than absent: `0 ?? platformRate` reads `0`, not
    // `platformRate`, so every Phase-1-only row displayed a rate of zero.
    rate: roundMoney(Number(row.platformRate || 0) + Number(row.vendorRate || 0)),
    // `amount` alone, never a `postedAmount ?? amount` fallback: `sync`
    // keeps the two equal for every status once a sync settles (and a
    // PENDING row's `postedAmount` is explicitly `0`, so that same `??`
    // mistake showed every unapproved row's amount as zero too).
    amount: Number(row.amount) || 0,
    currency: String(row.currency ?? ""),
    status: String(row.status ?? "pending"),
    holdUntil: row.holdUntil ? new Date(row.holdUntil as string).toISOString() : undefined,
    createdAt: new Date(row.createdAt as string).toISOString(),
  }));

  // The vendor's own Report (P3-2): the affiliate's tracking code in place
  // of the name this function otherwise projects — read separately rather
  // than via a `$lookup` in the aggregation above, so a vendor-scoped call
  // never even fetches the real name into memory on its way to a field
  // that gets overwritten.
  if (scope?.vendorId && items.length > 0) {
    const { TrackingCode } = await import("@/models/tracking-code.model");
    const affiliateIds = [...new Set(items.map((item) => item.affiliateId))].map(
      (id) => new Types.ObjectId(id),
    );
    const codes = await TrackingCode.find({ affiliateId: { $in: affiliateIds }, isMain: true })
      .select("affiliateId code")
      .lean<Array<{ affiliateId: Types.ObjectId; code: string }>>();
    const codeByAffiliateId = new Map(codes.map((code) => [String(code.affiliateId), code.code]));
    for (const item of items) {
      item.affiliateCode = codeByAffiliateId.get(item.affiliateId) || "—";
    }
  }

  return {
    items,
    page: query.page,
    limit: query.limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / query.limit)),
    engineAvailable: true,
  };
}
