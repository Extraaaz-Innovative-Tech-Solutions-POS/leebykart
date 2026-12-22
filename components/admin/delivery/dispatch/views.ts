/**
 * The dispatch board's tabs, read by the page on the server
 * (dispatch-list-view.tsx) and by the board in the browser
 * (dispatch-board.tsx), so both open the same view from one query string.
 * Free of server and client code alike, so either side can import it.
 */

/** The exceptions first, then a parcel's way from waiting for a job to done. */
export const DISPATCH_VIEWS = ["attention", "ready", "queue", "active", "done"] as const;
export type DispatchView = (typeof DISPATCH_VIEWS)[number];

/** The view the board opens on; it stays out of the URL. */
export const DEFAULT_VIEW: DispatchView = "attention";

export const VIEW_LABEL: Record<DispatchView, string> = {
  attention: "Needs attention",
  ready: "Ready to dispatch",
  queue: "Queue",
  active: "Active",
  done: "Done",
};

/** The statuses a view can be narrowed to. */
export const VIEW_STATUSES: Record<DispatchView, readonly string[]> = {
  attention: ["unassigned", "failed_attempt"],
  ready: [],
  queue: [],
  active: ["assigned", "picked_up"],
  done: ["delivered", "returned", "cancelled"],
};

/**
 * The view a query opens: its `view`; else, for a finished `status` alone
 * (a notification's `?status=returned`), the finished jobs; else the default.
 */
export function dispatchViewOf(query: { view?: DispatchView; status?: string }): DispatchView {
  if (query.view) return query.view;
  if (query.status && VIEW_STATUSES.done.includes(query.status)) return "done";
  return DEFAULT_VIEW;
}

/** The status filter as the view reads it: one of another view's statuses filters nothing. */
export function statusInView(view: DispatchView, status?: string): string | undefined {
  return status && VIEW_STATUSES[view].includes(status) ? status : undefined;
}
