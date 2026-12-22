import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";

/**
 * Which attributed orders an affiliate's "Orders" figure counts, wherever it
 * is shown (their dashboard, a campaign code's row, the admin list and detail).
 *
 * An order a person called off (`cancelled`) or whose payment window closed
 * unpaid (`expired`) was never a sale, and its commission is rejected or
 * reversed — counting it made Orders and Conversion read higher than the money
 * beside them. An expired order that is paid later drops back in on its own,
 * since the payment status changes. Refunded orders still count: the sale
 * happened, and the reversal shows on the commission row.
 *
 * Deliberately free of `server-only` and of any model import, so a plain
 * object check and a Mongo `$match` both use the one definition.
 */
export const AFFILIATE_COUNTED_ORDER_MATCH = {
  status: { $ne: ORDER_STATUS.CANCELLED },
  paymentStatus: { $ne: PAYMENT_STATUS.EXPIRED },
} as const;
