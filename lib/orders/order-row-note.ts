import { ORDER_STATUS } from "@/config/app.config";

/**
 * The one line an order row may carry under its order number.
 *
 * A row states no normal case: Pending, Delivered and Cancelled say everything
 * in their badge. A note is for the order that has something more — a parcel
 * that is on its way, an order that left in pieces, an address the courier
 * cannot deliver to, a pre-order still waiting for stock. Free of the DOM and
 * the translator so the choosing is testable on its own; the words are the
 * row's.
 */
export type OrderRowNote =
  | { kind: "address"; deadlineAt: string | null }
  | {
      kind: "shipments";
      /** The furthest stage some, but not all, of the parcels have reached. */
      stage: "delivered" | "shipped";
      count: number;
      total: number;
    }
  | { kind: "tracking"; carrier: string | null; trackingNumber: string | null }
  | { kind: "preorder"; status: string | null; releaseDate: string | null };

interface NoteLine {
  purchaseType?: string;
  preorderStatus?: string;
  preorderReleaseDate?: string;
}

/** An order as the shopper's list receives it, as far as a note reads it. */
export interface OrderNoteSource {
  status: string;
  subOrders?: Array<{ status: string }> | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  addressHold?: {
    state?: string | null;
    deadlineAt?: string | null;
    customerConfirmedAt?: string | null;
  } | null;
  hasPreorder?: boolean;
  preorderStatus?: string;
  preorderReleaseDate?: string;
  items?: NoteLine[] | null;
}

const ENDED = new Set<string>([ORDER_STATUS.DELIVERED, ORDER_STATUS.CANCELLED]);
const ON_THE_WAY = new Set<string>([ORDER_STATUS.SHIPPED, "out_for_delivery"]);
/** Pre-order states after which the shopper is no longer waiting on anything. */
const PREORDER_OVER = new Set(["cancelled", "expired", "fulfilled"]);

/**
 * The most pressing thing to say about an order, or nothing.
 *
 * The address comes first because shipping is stopped on it; then the parcels,
 * because a shopper whose first one arrived should not have to open the order
 * to learn it; then tracking; a pre-order's own state last.
 */
export function orderRowNote(order: OrderNoteSource): OrderRowNote | null {
  const hold = order.addressHold;
  if (
    hold?.state === "open" &&
    !hold.customerConfirmedAt &&
    !ENDED.has(order.status)
  ) {
    return { kind: "address", deadlineAt: hold.deadlineAt || null };
  }

  // Single-seller orders arrive with no sub-orders, and a cancelled parcel is
  // not one the shopper is still waiting for.
  const parcels = (order.subOrders ?? []).filter(
    (parcel) => parcel.status !== ORDER_STATUS.CANCELLED,
  );
  if (parcels.length > 1) {
    const delivered = parcels.filter(
      (parcel) => parcel.status === ORDER_STATUS.DELIVERED,
    ).length;
    const sent = parcels.filter(
      (parcel) =>
        parcel.status === ORDER_STATUS.DELIVERED || ON_THE_WAY.has(parcel.status),
    ).length;
    if (delivered > 0 && delivered < parcels.length) {
      return {
        kind: "shipments",
        stage: "delivered",
        count: delivered,
        total: parcels.length,
      };
    }
    if (sent > 0 && sent < parcels.length) {
      return {
        kind: "shipments",
        stage: "shipped",
        count: sent,
        total: parcels.length,
      };
    }
  }

  if (ON_THE_WAY.has(order.status) && (order.carrier || order.trackingNumber)) {
    return {
      kind: "tracking",
      carrier: order.carrier || null,
      trackingNumber: order.trackingNumber || null,
    };
  }

  if (order.hasPreorder) {
    const line = (order.items ?? []).find(
      (item) => item.purchaseType === "preorder",
    );
    const status = order.preorderStatus || line?.preorderStatus || null;
    // A pre-order that is over has nothing left to wait for; its badge says so.
    if (status && PREORDER_OVER.has(status)) return null;
    return {
      kind: "preorder",
      status,
      releaseDate: order.preorderReleaseDate || line?.preorderReleaseDate || null,
    };
  }

  return null;
}
