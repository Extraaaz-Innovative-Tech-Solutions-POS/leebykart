import { cache } from "react";
import { connectDB } from "@/lib/db";
import { listResult, type ListResult } from "@/lib/api/list-query";
import { DeliveryJob, DELIVERY_JOB_STATUS } from "@/models/delivery-job.model";
import { getSettings } from "@/models/settings.model";
import { listReadyConsignments } from "./auto-dispatch";
import { BOARD_VIEWS, viewFilter, type BoardView } from "./dispatch-board";
import { periodBounds, periodKey, resolveTimeZone } from "./periods";

/**
 * What the dispatch board page (/admin/dispatch) reads besides its views
 * (dispatch-board.ts): the consignments still waiting for a job, and the
 * store-wide figures above the board.
 */

export interface ReadyConsignmentRow {
  /** Order and consignment together: the row's key. */
  id: string;
  orderId: string;
  orderNumber?: string;
  subOrderIndex: number;
  status: string;
}

/**
 * Consignments a store rider may carry that have no job yet, once per request:
 * the figures count them and the "Ready to dispatch" view lists them. The scan
 * reads the oldest candidate orders (auto-dispatch.ts), so it is a bounded
 * list, paged here rather than in the database.
 */
const readyConsignments = cache(() => listReadyConsignments());

export async function fetchReadyConsignmentList(query: {
  page: number;
  limit: number;
  /** Part of an order number, already regex-escaped (`SafeSearchSchema`). */
  search?: string;
}): Promise<ListResult<ReadyConsignmentRow>> {
  const search = query.search?.replace(/^#/, "");
  const pattern = search ? new RegExp(search, "i") : null;
  const matches = (await readyConsignments()).filter((item) => !pattern || pattern.test(item.orderNumber ?? ""));
  const start = (query.page - 1) * query.limit;
  const items = matches.slice(start, start + query.limit).map((item) => ({
    id: `${item.orderId}:${item.subOrderIndex}`,
    orderId: item.orderId,
    ...(item.orderNumber ? { orderNumber: item.orderNumber } : {}),
    subOrderIndex: item.subOrderIndex,
    status: item.status,
  }));
  return listResult(items, query.page, query.limit, matches.length);
}

export interface DispatchStats extends Record<BoardView, number> {
  /** Consignments with no job yet. */
  ready: number;
  /** Since midnight in the store's delivery time zone. */
  deliveredToday: number;
}

/** The whole store's board right now, whatever the filters below it show. */
export async function fetchDispatchStats(): Promise<DispatchStats> {
  await connectDB();
  const timeZone = resolveTimeZone((await getSettings()).delivery?.timeZone);
  const today = periodBounds("day", periodKey("day", new Date(), timeZone), timeZone);
  const [views, deliveredToday, ready] = await Promise.all([
    Promise.all(BOARD_VIEWS.map((view) => DeliveryJob.countDocuments(viewFilter(view)))),
    DeliveryJob.countDocuments({
      status: DELIVERY_JOB_STATUS.DELIVERED,
      deliveredAt: { $gte: today.start, $lt: today.end },
    }),
    readyConsignments(),
  ]);
  return {
    ...(Object.fromEntries(BOARD_VIEWS.map((view, index) => [view, views[index]])) as Record<BoardView, number>),
    ready: ready.length,
    deliveredToday,
  };
}
