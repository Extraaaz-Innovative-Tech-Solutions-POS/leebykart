import { Types } from "mongoose";
import { connectDB } from "@/lib/db";
import { serializeRows } from "@/lib/api/list-query";
import { jobsWithCancelledOrders } from "@/lib/delivery/cancellation";
import { User } from "@/models";
import { DeliveryJob, DELIVERY_JOB_STATUS, type IDeliveryJob } from "@/models/delivery-job.model";

/**
 * The dispatch board's views (delivery v2 plan §4.6), shared by the board page
 * (/admin/dispatch, a numbered page at a time) and GET
 * /api/admin/dispatch/jobs (a cursor at a time). A dispatcher opens on
 * "attention": waiting jobs the engine flagged and failed attempts, so the
 * exceptions come first and the rest of the fleet stays out of the way.
 */
export const BOARD_VIEWS = ["attention", "queue", "active", "done"] as const;
export type BoardView = (typeof BOARD_VIEWS)[number];

export const isBoardView = (value: unknown): value is BoardView =>
  typeof value === "string" && (BOARD_VIEWS as readonly string[]).includes(value);

const S = DELIVERY_JOB_STATUS;

/** The jobs a view holds. The views do not overlap, so the counts add up. */
export function viewFilter(view: BoardView): Record<string, unknown> {
  switch (view) {
    case "attention":
      return { $or: [{ status: S.UNASSIGNED, attention: { $exists: true } }, { status: S.FAILED_ATTEMPT }] };
    case "queue":
      return { status: S.UNASSIGNED, attention: { $exists: false } };
    case "active":
      return { status: { $in: [S.ASSIGNED, S.PICKED_UP] } };
    case "done":
      return { status: { $in: [S.DELIVERED, S.RETURNED, S.CANCELLED] } };
  }
}

/** Waiting views read oldest first (the longest wait on top); the others newest first. */
export const oldestFirst = (view: BoardView) => view === "attention" || view === "queue";

export function encodeCursor(job: { createdAt: Date | string; _id: unknown }): string {
  return Buffer.from(`${new Date(job.createdAt).getTime()}_${String(job._id)}`).toString("base64url");
}

export function decodeCursor(raw: string | null): { at: Date; id: Types.ObjectId } | null {
  if (!raw) return null;
  const [ms, id] = Buffer.from(raw, "base64url").toString().split("_");
  const at = new Date(Number(ms));
  if (Number.isNaN(at.getTime()) || !id || !Types.ObjectId.isValid(id)) return null;
  return { at, id: new Types.ObjectId(id) };
}

export interface BoardFilters {
  branchId?: string;
  zoneId?: string;
  riderId?: string;
  /** One status inside the view. */
  status?: string;
  from?: Date;
  to?: Date;
  /** Part of an order number, already regex-escaped (`SafeSearchSchema`). */
  search?: string;
}

/** Everything but the view and the paging: what the counts share with the list. */
export function sharedFilter(filters: BoardFilters): Record<string, unknown> {
  const query: Record<string, unknown> = {};
  if (filters.branchId && Types.ObjectId.isValid(filters.branchId)) query.branchId = new Types.ObjectId(filters.branchId);
  if (filters.riderId && Types.ObjectId.isValid(filters.riderId)) query.riderId = new Types.ObjectId(filters.riderId);
  if (filters.zoneId === "none") query.zoneId = { $exists: false };
  else if (filters.zoneId) query.zoneId = filters.zoneId;
  if (filters.from || filters.to) {
    query.createdAt = { ...(filters.from ? { $gte: filters.from } : {}), ...(filters.to ? { $lt: filters.to } : {}) };
  }
  // The board prints an order number with its #, so a search may carry one.
  const search = filters.search?.replace(/^#/, "");
  if (search) query.orderNumber = new RegExp(search, "i");
  return query;
}

export type PagedBoardJob = IDeliveryJob & {
  orderCancelled: boolean;
  /** Who holds the job, and who it is offered to, by name. */
  riderName?: string;
  offerRiderName?: string;
};

type Counts = Record<BoardView, number>;

/** How many jobs each view holds under the shared filters: the tabs' figures. */
const countViews = async (shared: Record<string, unknown>): Promise<Counts> => {
  const counted = await Promise.all(
    BOARD_VIEWS.map((view) => DeliveryJob.countDocuments({ $and: [shared, viewFilter(view)] })),
  );
  return Object.fromEntries(BOARD_VIEWS.map((view, index) => [view, counted[index]])) as Counts;
};

/** Every view's count under the filters, for a page that lists something else (the ready consignments). */
export async function countDispatchViews(filters: BoardFilters): Promise<Counts> {
  await connectDB();
  return countViews(sharedFilter(filters));
}

/** A page of jobs with who holds or is offered each by name, and whose order was cancelled. */
async function named(page: IDeliveryJob[]): Promise<PagedBoardJob[]> {
  const cancelled = await jobsWithCancelledOrders(
    page.filter((job) => job.status !== S.DELIVERED && job.status !== S.RETURNED && job.status !== S.CANCELLED),
  );
  const riderIds = [
    ...new Set(page.flatMap((job) => [job.riderId, job.offer?.riderId]).filter(Boolean).map(String)),
  ];
  const users = riderIds.length
    ? await User.find({ _id: { $in: riderIds } })
        .select("name email")
        .lean<Array<{ _id: unknown; name?: string; email?: string }>>()
    : [];
  const nameOf = new Map(users.map((user) => [String(user._id), user.name || user.email || "Rider"]));
  return page.map((job) => ({
    ...job,
    orderCancelled: cancelled.has(String(job._id)),
    ...(job.riderId ? { riderName: nameOf.get(String(job.riderId)) ?? "Rider" } : {}),
    ...(job.offer ? { offerRiderName: nameOf.get(String(job.offer.riderId)) ?? "Rider" } : {}),
  }));
}

/** The list's own clauses: the shared filters, the view, and one status inside it. */
const listClauses = (shared: Record<string, unknown>, view: BoardView, status?: string) => [
  shared,
  viewFilter(view),
  ...(status ? [{ status }] : []),
];

export async function pageDispatchBoard(input: {
  view: BoardView;
  filters: BoardFilters;
  cursor: string | null;
  limit: number;
}): Promise<{ items: PagedBoardJob[]; nextCursor: string | null; counts: Counts }> {
  await connectDB();
  const shared = sharedFilter(input.filters);
  const asc = oldestFirst(input.view);

  const clauses: Record<string, unknown>[] = listClauses(shared, input.view, input.filters.status);
  const cursor = decodeCursor(input.cursor);
  if (cursor) {
    const op = asc ? "$gt" : "$lt";
    clauses.push({ $or: [{ createdAt: { [op]: cursor.at } }, { createdAt: cursor.at, _id: { [op]: cursor.id } }] });
  }

  const [rows, counts] = await Promise.all([
    DeliveryJob.find({ $and: clauses })
      .sort({ createdAt: asc ? 1 : -1, _id: asc ? 1 : -1 })
      .limit(input.limit + 1)
      .lean<IDeliveryJob[]>(),
    countViews(shared),
  ]);
  const hasMore = rows.length > input.limit;
  const page = hasMore ? rows.slice(0, input.limit) : rows;
  return {
    items: await named(page),
    nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
    counts,
  };
}

/**
 * A job as the board page draws it: what its columns and its waiting reason
 * read, and nothing else (no address, no history), with dates as ISO strings.
 */
export interface DispatchBoardRow {
  _id: string;
  orderId: string;
  orderNumber?: string;
  subOrderIndex: number;
  branchName?: string;
  riderId?: string;
  riderName?: string;
  status: string;
  priority?: "normal" | "high";
  orderCancelled: boolean;
  attention?: { reason: string; since: string };
  offer?: { riderId: string; expiresAt: string };
  offerRiderName?: string;
  declines?: unknown[];
  dueBy?: string;
  amountDue: number;
  distanceKm?: number;
  /** Attempts made so far. */
  attempts: number;
  attemptLimit: number;
  createdAt: string;
}

const boardRow = (job: PagedBoardJob) => ({
  _id: job._id,
  orderId: job.orderId,
  orderNumber: job.orderNumber,
  subOrderIndex: job.subOrderIndex,
  branchName: job.branchName,
  riderId: job.riderId,
  riderName: job.riderName,
  status: job.status,
  priority: job.priority,
  orderCancelled: job.orderCancelled,
  attention: job.attention,
  offer: job.offer ? { riderId: job.offer.riderId, expiresAt: job.offer.expiresAt } : undefined,
  offerRiderName: job.offerRiderName,
  declines: job.declines,
  dueBy: job.dueBy,
  amountDue: job.amountDue ?? 0,
  distanceKm: job.distanceKm,
  attempts: job.attempts?.length ?? 0,
  attemptLimit: job.attemptLimit,
  createdAt: job.createdAt,
});

/**
 * One numbered page of a view, for the board page: its rows, how many the
 * view holds under the filters (for the pagination), and the count of every
 * view (for the tabs). `readAt` is when it was read: the clock the waiting
 * reasons count from, so the server's render and the browser's agree.
 */
export async function readDispatchBoardPage(input: {
  view: BoardView;
  filters: BoardFilters;
  page: number;
  limit: number;
  /** Oldest or newest first; left out, the view's own order. */
  order?: "asc" | "desc";
}): Promise<{ items: DispatchBoardRow[]; total: number; counts: Counts; readAt: number }> {
  await connectDB();
  const shared = sharedFilter(input.filters);
  const asc = input.order ? input.order === "asc" : oldestFirst(input.view);
  const clauses = listClauses(shared, input.view, input.filters.status);

  const [rows, counts, narrowed] = await Promise.all([
    DeliveryJob.find({ $and: clauses })
      .sort({ createdAt: asc ? 1 : -1, _id: asc ? 1 : -1 })
      .skip((input.page - 1) * input.limit)
      .limit(input.limit)
      .lean<IDeliveryJob[]>(),
    countViews(shared),
    // With no status picked, the view's own count is the list's total.
    input.filters.status ? DeliveryJob.countDocuments({ $and: clauses }) : null,
  ]);
  return {
    items: serializeRows<DispatchBoardRow[]>((await named(rows)).map(boardRow)),
    total: narrowed ?? counts[input.view],
    counts,
    readAt: Date.now(),
  };
}
