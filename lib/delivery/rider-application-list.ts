import { connectDB } from "@/lib/db";
import { countForQuery, listResult, resolveListSort, serializeRows, type ListResult } from "@/lib/api/list-query";
import type { RiderApplicationListQuery } from "@/lib/validations/list-query";
import {
  RIDER_APPLICATION_STATUS,
  RiderApplication,
  type IRiderApplication,
} from "@/models/rider-application.model";
import { RiderInvite, type IRiderInvite } from "@/models/rider-invite.model";
import { User } from "@/models/user.model";
import { applicationListItem, inviteView, usersById } from "./application-admin-view";

/**
 * Rider applications and invitations as /admin/rider-applications lists them
 * (module spec §3, §19), shared by the page's server component and the GET
 * routes behind it so both read one query string the same way.
 */

/** The work queue: what is waiting for a reviewer, or for the applicant to fix. */
const QUEUE = [
  RIDER_APPLICATION_STATUS.SUBMITTED,
  RIDER_APPLICATION_STATUS.IN_REVIEW,
  RIDER_APPLICATION_STATUS.CHANGES_NEEDED,
];

type Person = { id: string; name: string; email?: string };

/** One row of the queue (`applicationListItem`) as it crosses to the browser: dates as ISO strings. */
export interface RiderApplicationListRow {
  id: string;
  status: string;
  source: string;
  applicant: Person & { phone?: string; image?: string };
  documents: number;
  /** Times it was sent back for changes. */
  rounds: number;
  reviewer?: Person & { at: string };
  submittedAt?: string;
  decidedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** One invitation (`inviteView`) as it crosses to the browser. */
export interface RiderInviteListRow {
  id: string;
  name: string;
  email: string;
  phone?: string;
  status: "pending" | "used" | "expired";
  expiresAt: string;
  usedAt?: string;
  applicationId?: string;
  sentVia: Array<"email" | "sms">;
  invitedBy: Person;
  createdAt: string;
}

export async function fetchRiderApplicationList(
  query: RiderApplicationListQuery,
): Promise<ListResult<RiderApplicationListRow>> {
  await connectDB();
  const view = query.status ?? "waiting";
  const filter: Record<string, unknown> = {};
  if (view === "waiting") filter.status = { $in: QUEUE };
  else if (view !== "any" && view !== "invitations") filter.status = view;
  if (query.source && query.source !== "all") filter.source = query.source;
  if (query.search) {
    // Only applicants' accounts are searched, so a common word cannot fill
    // the match with customers before it reaches them.
    const pattern = new RegExp(query.search, "i");
    const applicants = await User.find({
      _id: { $in: await RiderApplication.distinct("userId") },
      $or: [{ name: pattern }, { email: pattern }, { phone: pattern }],
    })
      .select("_id")
      .lean<Array<{ _id: unknown }>>();
    filter.userId = { $in: applicants.map((user) => user._id) };
  }

  // The queue is worked oldest first; everything else shows the latest change first.
  const sort = query.sortBy
    ? resolveListSort({ sortBy: query.sortBy, sortOrder: query.sortOrder, allowed: ["submittedAt"], unique: [] })
    : view === "waiting"
      ? { submittedAt: 1 as const, _id: 1 as const }
      : { updatedAt: -1 as const, _id: -1 as const };
  const [rows, total] = await Promise.all([
    RiderApplication.find(filter)
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean<IRiderApplication[]>(),
    countForQuery(RiderApplication, filter),
  ]);
  const users = await usersById(rows.flatMap((row) => [row.userId, row.review?.by]));
  return listResult(
    serializeRows<RiderApplicationListRow[]>(rows.map((row) => applicationListItem(row, users))),
    query.page,
    query.limit,
    total,
  );
}

export async function fetchRiderInviteList(
  query: Pick<RiderApplicationListQuery, "page" | "limit" | "search" | "sortBy" | "sortOrder">,
): Promise<ListResult<RiderInviteListRow>> {
  await connectDB();
  const filter: Record<string, unknown> = {};
  if (query.search) {
    const pattern = new RegExp(query.search, "i");
    filter.$or = [{ name: pattern }, { email: pattern }];
  }
  const sort = resolveListSort({ sortBy: query.sortBy, sortOrder: query.sortOrder, allowed: ["createdAt"], unique: [] });
  const [rows, total] = await Promise.all([
    RiderInvite.find(filter)
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean<IRiderInvite[]>(),
    countForQuery(RiderInvite, filter),
  ]);
  const users = await usersById(rows.map((row) => row.createdBy));
  const now = new Date();
  return listResult(
    serializeRows<RiderInviteListRow[]>(rows.map((row) => inviteView(row, users, now))),
    query.page,
    query.limit,
    total,
  );
}

export interface RiderApplicationStats {
  /** Sent in and not decided: new, or taken for review. */
  waitingForReview: number;
  /** Sent back, with the applicant to fix. */
  changesNeeded: number;
  approved: number;
  rejected: number;
  /** Sent and neither used nor expired. */
  invitesWaiting: number;
}

export async function fetchRiderApplicationStats(): Promise<RiderApplicationStats> {
  await connectDB();
  const [byStatus, invitesWaiting] = await Promise.all([
    RiderApplication.aggregate<{ _id: string; count: number }>([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    RiderInvite.countDocuments({ usedAt: { $exists: false }, expiresAt: { $gt: new Date() } }),
  ]);
  const count = new Map(byStatus.map((row) => [row._id, row.count]));
  const of = (status: string) => count.get(status) ?? 0;
  return {
    waitingForReview: of(RIDER_APPLICATION_STATUS.SUBMITTED) + of(RIDER_APPLICATION_STATUS.IN_REVIEW),
    changesNeeded: of(RIDER_APPLICATION_STATUS.CHANGES_NEEDED),
    approved: of(RIDER_APPLICATION_STATUS.APPROVED),
    rejected: of(RIDER_APPLICATION_STATUS.REJECTED),
    invitesWaiting,
  };
}
