import { Types, type PipelineStage } from "mongoose";
import { connectDB } from "@/lib/db";
import { countForQuery, listResult, resolveListSort, type ListResult } from "@/lib/api/list-query";
import type { RiderPayoutListQuery } from "@/lib/validations/list-query";
import { RIDER_PAYOUT_STATUS, RiderPayout, type IRiderPayout } from "@/models/rider-payout.model";
import { RiderWallet } from "@/models/rider-wallet.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { managerPayoutViews } from "./payout-view";
import { periodBounds, periodKey, resolveTimeZone } from "./periods";

/**
 * Rider payouts as /admin/rider-payouts lists them (module spec §9, §19),
 * shared by the page's server component and GET /api/admin/rider-payouts.
 */

export type RiderPayoutListRow = Awaited<ReturnType<typeof managerPayoutViews>>[number];

/** Requests first, then what waits to be paid, then the rest; ties newest first. */
const QUEUE_ORDER: PipelineStage.AddFields = {
  $addFields: {
    queueRank: {
      $switch: {
        branches: [
          { case: { $eq: ["$status", RIDER_PAYOUT_STATUS.REQUESTED] }, then: 0 },
          { case: { $eq: ["$status", RIDER_PAYOUT_STATUS.PENDING] }, then: 1 },
        ],
        default: 2,
      },
    },
  },
};

export async function fetchRiderPayoutList(query: RiderPayoutListQuery): Promise<ListResult<RiderPayoutListRow>> {
  await connectDB();
  // An aggregation casts nothing, so ids are ObjectIds here already.
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.source && query.source !== "all") filter.source = query.source;
  if (query.rider && Types.ObjectId.isValid(query.rider)) filter.riderId = new Types.ObjectId(query.rider);
  if (query.search) {
    const pattern = new RegExp(query.search, "i");
    const riders = await User.find({
      _id: { $in: await RiderPayout.distinct("riderId") },
      $or: [{ name: pattern }, { email: pattern }],
    })
      .select("_id")
      .lean<Array<{ _id: Types.ObjectId }>>();
    filter.$or = [{ number: pattern }, { riderId: { $in: riders.map((rider) => rider._id) } }];
  }

  // A sort the viewer picked replaces the queue order.
  const sort = query.sortBy
    ? resolveListSort({ sortBy: query.sortBy, sortOrder: query.sortOrder, allowed: ["createdAt", "amount"] })
    : { queueRank: 1 as const, createdAt: -1 as const, _id: -1 as const };
  const [rows, total] = await Promise.all([
    RiderPayout.aggregate<IRiderPayout>([
      { $match: filter },
      QUEUE_ORDER,
      { $sort: sort },
      { $skip: (query.page - 1) * query.limit },
      { $limit: query.limit },
      { $project: { queueRank: 0 } },
    ]),
    countForQuery(RiderPayout, filter),
  ]);
  return listResult(await managerPayoutViews(rows), query.page, query.limit, total);
}

export interface RiderPayoutStats {
  /** Payouts riders asked for that nobody has approved yet. */
  requests: number;
  /** Approved and not sent yet. */
  waitingAmount: number;
  /** Recorded as paid since the 1st, in the store's delivery time zone. */
  paidThisMonth: number;
  /** Paid, but the money never reached the rider. */
  didNotArrive: number;
  /** What riders have earned and not been paid yet. */
  owedToRiders: number;
}

export async function fetchRiderPayoutStats(): Promise<RiderPayoutStats> {
  await connectDB();
  const timeZone = resolveTimeZone((await getSettings()).delivery?.timeZone);
  const month = periodBounds("month", periodKey("month", new Date(), timeZone), timeZone);
  const [byStatus, [paid], [wallets]] = await Promise.all([
    RiderPayout.aggregate<{ _id: string; count: number; amount: number }>([
      { $group: { _id: "$status", count: { $sum: 1 }, amount: { $sum: "$amount" } } },
    ]),
    RiderPayout.aggregate<{ amount: number }>([
      { $match: { status: RIDER_PAYOUT_STATUS.PAID, paidAt: { $gte: month.start, $lt: month.end } } },
      { $group: { _id: null, amount: { $sum: "$amount" } } },
    ]),
    RiderWallet.aggregate<{ earnings: number }>([{ $group: { _id: null, earnings: { $sum: "$earnings" } } }]),
  ]);
  const of = new Map(byStatus.map((row) => [row._id, row]));
  return {
    requests: of.get(RIDER_PAYOUT_STATUS.REQUESTED)?.count ?? 0,
    waitingAmount: of.get(RIDER_PAYOUT_STATUS.PENDING)?.amount ?? 0,
    paidThisMonth: paid?.amount ?? 0,
    didNotArrive: of.get(RIDER_PAYOUT_STATUS.FAILED)?.count ?? 0,
    owedToRiders: wallets?.earnings ?? 0,
  };
}
