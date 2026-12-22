import { Types } from "mongoose";
import { connectDB } from "@/lib/db";
import { listResult, resolveListSort, type ListResult } from "@/lib/api/list-query";
import type { RiderJobListQuery } from "@/lib/validations/list-query";
import {
  DeliveryJob,
  DELIVERY_JOB_STATUS,
  OPEN_DELIVERY_JOB_STATUSES,
  type DeliveryJobStatus,
  type IDeliveryJob,
} from "@/models/delivery-job.model";
import { jobsWithCancelledOrders } from "./cancellation";

/**
 * One rider's jobs, a page at a time, for the Jobs tab of their page
 * (/admin/riders/[id], GET /api/admin/riders/[id]/jobs): the jobs given to
 * them, newest first, as the dispatch board words them, and how many each tab
 * holds.
 */

const S = DELIVERY_JOB_STATUS;

/** The statuses each tab holds; "open" is every job not finished yet. */
const TAB_STATUSES: Record<NonNullable<RiderJobListQuery["status"]>, DeliveryJobStatus[]> = {
  open: OPEN_DELIVERY_JOB_STATUSES,
  delivered: [S.DELIVERED],
  returned: [S.RETURNED],
  cancelled: [S.CANCELLED],
};

export type RiderJobCounts = Record<"all" | keyof typeof TAB_STATUSES, number>;

export interface RiderJobRow {
  _id: string;
  orderId: string;
  orderNumber?: string;
  branchName?: string;
  status: string;
  /** An open job whose order was cancelled: the rider is to bring the parcel back. */
  orderCancelled: boolean;
  amountDue: number;
  distanceKm?: number;
  /** Attempts made so far. */
  attempts: number;
  attemptLimit: number;
  createdAt: string;
}

const FIELDS = "orderId orderNumber subOrderId branchName status amountDue distanceKm attempts attemptLimit createdAt";

export async function fetchRiderJobList(
  riderId: string,
  query: RiderJobListQuery,
): Promise<ListResult<RiderJobRow> & { counts: RiderJobCounts }> {
  await connectDB();
  // What the tabs share: the rider, and the order number searched for. An
  // aggregation casts nothing, so the id is an ObjectId already.
  const shared: Record<string, unknown> = { riderId: new Types.ObjectId(riderId) };
  const search = query.search?.replace(/^#/, "");
  if (search) shared.orderNumber = new RegExp(search, "i");
  const filter = { ...shared, ...(query.status ? { status: { $in: TAB_STATUSES[query.status] } } : {}) };

  const sort = resolveListSort({ sortBy: query.sortBy, sortOrder: query.sortOrder, allowed: ["createdAt"], unique: [] });
  const [jobs, total, byStatus] = await Promise.all([
    DeliveryJob.find(filter)
      .select(FIELDS)
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean<IDeliveryJob[]>(),
    DeliveryJob.countDocuments(filter),
    DeliveryJob.aggregate<{ _id: string; count: number }>([
      { $match: shared },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);
  // Only an open job can still be carrying a cancelled order's parcel.
  const cancelled = await jobsWithCancelledOrders(
    jobs.filter((job) => OPEN_DELIVERY_JOB_STATUSES.includes(job.status)),
  );

  const countOf = new Map(byStatus.map((row) => [row._id, row.count]));
  const sum = (statuses: readonly string[]) => statuses.reduce((total, status) => total + (countOf.get(status) ?? 0), 0);
  const counts: RiderJobCounts = {
    all: sum([...countOf.keys()]),
    open: sum(TAB_STATUSES.open),
    delivered: sum(TAB_STATUSES.delivered),
    returned: sum(TAB_STATUSES.returned),
    cancelled: sum(TAB_STATUSES.cancelled),
  };

  const items = jobs.map(
    (job): RiderJobRow => ({
      _id: String(job._id),
      orderId: String(job.orderId),
      ...(job.orderNumber ? { orderNumber: job.orderNumber } : {}),
      ...(job.branchName ? { branchName: job.branchName } : {}),
      status: job.status,
      orderCancelled: cancelled.has(String(job._id)),
      amountDue: job.amountDue ?? 0,
      ...(typeof job.distanceKm === "number" ? { distanceKm: job.distanceKm } : {}),
      attempts: job.attempts?.length ?? 0,
      attemptLimit: job.attemptLimit,
      createdAt: new Date(job.createdAt).toISOString(),
    }),
  );
  return { ...listResult(items, query.page, query.limit, total), counts };
}
