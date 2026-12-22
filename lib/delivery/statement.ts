import { Types } from "mongoose";
import * as z from "zod";
import { connectDB } from "@/lib/db";
import { listResult, type ListResult } from "@/lib/api/list-query";
import { buildCsv } from "@/lib/finance/csv";
import { afterTimeCursor, encodeTimeCursor } from "@/lib/api-core/shop/time-cursor";
import { periodBounds, resolveTimeZone } from "@/lib/delivery/periods";
import { getSettings } from "@/models/settings.model";
import { Order } from "@/models/order.model";
import { RiderPayout } from "@/models/rider-payout.model";
import { RIDER_WALLET_ENTRY_TYPE, RiderWalletEntry, type IRiderWalletEntry } from "@/models/rider-wallet-entry.model";
import { ENTRY_TYPE_LABEL } from "@/lib/delivery/statement-labels";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.coerce.number().min(0);

/** The filters of the Transactions tab; the CSV takes the same ones. */
export const StatementQuery = z.object({
  type: z.enum(Object.values(RIDER_WALLET_ENTRY_TYPE) as [string, ...string[]]).optional(),
  book: z.enum(["own", "marketplace"]).optional(),
  from: day.optional(),
  to: day.optional(),
  minAmount: money.optional(),
  maxAmount: money.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type StatementFilters = z.infer<typeof StatementQuery>;

export interface StatementRow {
  id: string;
  type: string;
  label: string;
  createdAt: string;
  amount: number;
  currency: string;
  /** Change to earnings minus cash held: what the entry did to the rider's balance. */
  movement: number;
  /** The rider's balance (earnings minus cash held) right after this entry. */
  balance: number;
  book?: "own" | "marketplace";
  note?: string;
  jobId?: string;
  orderId?: string;
  orderNumber?: string;
  payoutId?: string;
  payoutNumber?: string;
  handoverId?: string;
}

const cents = (value: number) => Math.round(value * 100) / 100;

/** The filters as the entries' query: the rider's own, the store's days, both ends included. */
async function statementQuery(riderId: string, filters: StatementFilters): Promise<Record<string, unknown>> {
  const query: Record<string, unknown> = { riderId: new Types.ObjectId(riderId) };
  if (filters.type) query.type = filters.type;
  if (filters.book) query.book = filters.book;
  if (filters.minAmount !== undefined || filters.maxAmount !== undefined) {
    query.amount = {
      ...(filters.minAmount !== undefined ? { $gte: filters.minAmount } : {}),
      ...(filters.maxAmount !== undefined ? { $lte: filters.maxAmount } : {}),
    };
  }
  if (filters.from || filters.to) {
    const timeZone = resolveTimeZone((await getSettings()).delivery?.timeZone);
    const range: Record<string, Date> = {};
    if (filters.from) range.$gte = periodBounds("day", filters.from, timeZone).start;
    if (filters.to) range.$lt = periodBounds("day", filters.to, timeZone).end;
    query.createdAt = range;
  }
  return query;
}

/** A page of entries, newest first, as the screen reads them: names, and the balance after each. */
async function statementRows(riderId: string, page: IRiderWalletEntry[]): Promise<StatementRow[]> {
  if (page.length === 0) return [];
  // The balance after the newest row on the page is every movement up to and including it,
  // whatever the filters; the rows below it step back from there.
  const first = page[0];
  const [sum] = await RiderWalletEntry.aggregate<{ total: number }>([
    {
      $match: {
        riderId: new Types.ObjectId(riderId),
        $or: [{ createdAt: { $lt: first.createdAt } }, { createdAt: first.createdAt, _id: { $lte: first._id } }],
      },
    },
    { $group: { _id: null, total: { $sum: { $subtract: ["$earningsDelta", "$cashHeldDelta"] } } } },
  ]);

  const orderIds = [...new Set(page.map((row) => row.orderId).filter(Boolean).map(String))];
  const payoutIds = [...new Set(page.map((row) => row.payoutId).filter(Boolean).map(String))];
  const [orders, payouts] = await Promise.all([
    orderIds.length
      ? Order.find({ _id: { $in: orderIds } }).select("orderNumber").lean<Array<{ _id: unknown; orderNumber?: string }>>()
      : [],
    payoutIds.length
      ? RiderPayout.find({ _id: { $in: payoutIds } }).select("number").lean<Array<{ _id: unknown; number?: string }>>()
      : [],
  ]);
  const orderNumber = new Map(orders.map((order) => [String(order._id), order.orderNumber]));
  const payoutNumber = new Map(payouts.map((payout) => [String(payout._id), payout.number]));

  let balance = sum?.total ?? 0;
  return page.map((row): StatementRow => {
    const movement = cents(row.earningsDelta - row.cashHeldDelta);
    const item: StatementRow = {
      id: String(row._id),
      type: row.type,
      label: ENTRY_TYPE_LABEL[row.type] ?? row.type,
      createdAt: new Date(row.createdAt).toISOString(),
      amount: row.amount,
      currency: row.currency,
      movement,
      balance: cents(balance),
      ...(row.book ? { book: row.book } : {}),
      ...(row.note ? { note: row.note } : {}),
      ...(row.jobId ? { jobId: String(row.jobId) } : {}),
      ...(row.orderId ? { orderId: String(row.orderId), orderNumber: orderNumber.get(String(row.orderId)) } : {}),
      ...(row.payoutId ? { payoutId: String(row.payoutId), payoutNumber: payoutNumber.get(String(row.payoutId)) } : {}),
      ...(row.handoverId ? { handoverId: String(row.handoverId) } : {}),
    };
    balance -= row.earningsDelta - row.cashHeldDelta;
    return item;
  });
}

/** Entries, payouts and handovers are all wallet entries: this is the one list of them, by cursor. */
export async function loadStatement(
  riderId: string,
  filters: StatementFilters,
): Promise<{ items: StatementRow[]; nextCursor: string | null }> {
  await connectDB();
  const limit = filters.limit ?? 25;
  const and: Record<string, unknown>[] = [await statementQuery(riderId, filters)];
  if (filters.cursor) and.push(afterTimeCursor(filters.cursor));

  const rows = await RiderWalletEntry.find({ $and: and })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean<IRiderWalletEntry[]>();
  const page = rows.slice(0, limit);
  if (page.length === 0) return { items: [], nextCursor: null };
  return {
    items: await statementRows(riderId, page),
    nextCursor: rows.length > limit ? encodeTimeCursor(page[page.length - 1]) : null,
  };
}

/**
 * One numbered page of the list, for the rider page's Transactions tab: its
 * rows, with the balance worked out the same way, and how many entries the
 * filters match.
 */
export async function loadStatementPage(
  riderId: string,
  filters: StatementFilters,
  paging: { page: number; limit: number },
): Promise<ListResult<StatementRow>> {
  await connectDB();
  const query = await statementQuery(riderId, filters);
  const [rows, total] = await Promise.all([
    RiderWalletEntry.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip((paging.page - 1) * paging.limit)
      .limit(paging.limit)
      .lean<IRiderWalletEntry[]>(),
    RiderWalletEntry.countDocuments(query),
  ]);
  return listResult(await statementRows(riderId, rows), paging.page, paging.limit, total);
}

export const STATEMENT_CSV_LIMIT = 5000;

export const RIDER_STATEMENT_CSV_HEADERS = [
  "Date", "Type", "Amount", "Currency", "Movement", "Balance", "Book", "Order", "Payout", "Job", "Handover", "Note",
] as const;

/** The same columns the screen shows, one row per entry. */
export function statementCsv(items: StatementRow[]): string {
  return buildCsv(
    [...RIDER_STATEMENT_CSV_HEADERS],
    items.map((row) => [
      row.createdAt,
      row.label,
      row.amount,
      row.currency,
      row.movement,
      row.balance,
      row.book ?? "",
      row.orderNumber ?? row.orderId ?? "",
      row.payoutNumber ?? row.payoutId ?? "",
      row.jobId ?? "",
      row.handoverId ?? "",
      row.note ?? "",
    ]),
  );
}

/** Every entry the filters match, newest first, up to the limit; `truncated` says whether more were left out. */
export async function loadStatementForExport(riderId: string, filters: StatementFilters) {
  const items: StatementRow[] = [];
  let cursor: string | undefined = filters.cursor;
  for (;;) {
    const page = await loadStatement(riderId, { ...filters, cursor, limit: 100 });
    items.push(...page.items);
    if (!page.nextCursor) return { items, truncated: false };
    if (items.length >= STATEMENT_CSV_LIMIT) return { items, truncated: true };
    cursor = page.nextCursor;
  }
}
