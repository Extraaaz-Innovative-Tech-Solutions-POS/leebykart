import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import { isPurchaseClaimStale } from "@/lib/shipping/carrier-config";
import { hasShippableItems } from "@/lib/shipping/packing";
import { isAddressHoldOpen } from "@/lib/orders/address-hold-policy";
import type { ICarrierAutomationSettings } from "@/models/settings.model";
import type { IShipment } from "@/models/shipment.model";
import type { IOrder, SubOrder } from "@/types";
import {
  isSubOrderPaid,
  resolveSubOrderPaymentStatus,
} from "@/lib/orders/order-payment-status";
import { codAdvancePaid, isCodAdvanceOrder } from "@/lib/payments/cod-advance";

/**
 * When a shipment is created without anyone clicking anything.
 *
 * Pure and exhaustively testable, and it returns *why* it declined rather than
 * a bare boolean — a sweep that silently skips an order is impossible to
 * diagnose, and "why did this not ship?" is the first question a merchant asks.
 */

export type AutoShipSkipReason =
  | "carriers_disabled"
  | "automation_disabled"
  | "sub_order_not_processing"
  | "not_paid"
  | "digital_only"
  | "pickup"
  | "nothing_shippable"
  | "below_min_value"
  | "above_max_value"
  | "country_not_allowed"
  | "already_shipped"
  | "address_hold"
  | "rider_delivery"
  | "cancelled"
  // Not returned by `isAutoShipEligible` itself — the worker decides this one
  // only once it has a quote in hand — but it is the same kind of "why this
  // did not ship" fact, so it is recorded the same way. See shipment-worker.ts.
  | "above_max_label_cost"
  // Also the worker's: the parcel was partly paid online as a cash-on-delivery
  // advance and no connected carrier can collect only its balance.
  | "partial_cod_unsupported";

/**
 * Every value `AutoShipSkipReason` can hold, for the Mongoose enum that
 * persists the last decision on a sub-order. Kept beside the type so the two
 * cannot drift — see `SubOrder.autoShip` in types/index.ts.
 */
export const AUTO_SHIP_SKIP_REASONS: AutoShipSkipReason[] = [
  "carriers_disabled",
  "automation_disabled",
  "sub_order_not_processing",
  "not_paid",
  "digital_only",
  "pickup",
  "nothing_shippable",
  "below_min_value",
  "above_max_value",
  "country_not_allowed",
  "already_shipped",
  "address_hold",
  "rider_delivery",
  "cancelled",
  "above_max_label_cost",
  "partial_cod_unsupported",
];

interface AutoShipDecision {
  eligible: boolean;
  reason?: AutoShipSkipReason;
}

type OrderForAutomation = Pick<
  IOrder,
  | "status"
  | "paymentStatus"
  | "paymentMethod"
  | "digitalOnly"
  | "total"
  | "shippingAddress"
  | "fulfillment"
> &
  Partial<Pick<IOrder, "addressHold" | "codAdvance">>;

type SubOrderForAutomation = Pick<
  SubOrder,
  "status" | "fulfillment" | "items" | "trackingNumber" | "paymentStatus"
>;

export function isAutoShipEligible(params: {
  order: OrderForAutomation;
  subOrder: SubOrderForAutomation;
  automation?: ICarrierAutomationSettings;
  carriersEnabled: boolean;
  /**
   * Only the purchase state and its clock are read, so callers are not made to
   * fetch (or fabricate) a whole shipment just to answer "is one already in
   * flight?". The clock is not optional decoration: without it an abandoned
   * claim is indistinguishable from a live one.
   */
  existingShipment?: {
    purchase?: Pick<NonNullable<IShipment["purchase"]>, "state" | "startedAt">;
  } | null;
  /**
   * A store rider holds this consignment (an open delivery job, lib/delivery):
   * the store's own rider carries it, so no courier label is bought. Without
   * this a label bought after the job was made would later make the rider's
   * delivery be refused as the courier's to confirm.
   */
  heldByRider?: boolean;
}): AutoShipDecision {
  const { order, subOrder, automation } = params;

  if (!params.carriersEnabled) {
    return { eligible: false, reason: "carriers_disabled" };
  }
  if (!automation?.enabled) {
    return { eligible: false, reason: "automation_disabled" };
  }

  if (
    order.status === ORDER_STATUS.CANCELLED ||
    subOrder.status === ORDER_STATUS.CANCELLED
  ) {
    return { eligible: false, reason: "cancelled" };
  }

  if (params.heldByRider) {
    return { eligible: false, reason: "rider_delivery" };
  }

  // The sub-order, not the order: on a split order one vendor may already have
  // shipped while another has not, and the sub-order is what a parcel maps to.
  if (subOrder.status !== ORDER_STATUS.PROCESSING) {
    return { eligible: false, reason: "sub_order_not_processing" };
  }

  // Money handed back in full leaves nothing to ship against. The refund is
  // written on the order, so a consignment stamped paid read as paid below.
  if (
    String(order.paymentStatus || "") === PAYMENT_STATUS.REFUNDED ||
    Boolean((order as { goodsRefundedAt?: unknown }).goodsRefundedAt)
  ) {
    return { eligible: false, reason: "not_paid" };
  }

  const isCod = String(order.paymentMethod || "").toLowerCase() === "cod";
  // Per consignment, like every other check in this function: on a split order
  // one vendor's collection says nothing about whether another's parcel has
  // been paid for.
  const paid = isSubOrderPaid(order, subOrder);
  // A COD order is unpaid by definition, so without this branch COD would
  // never auto-ship at all. One sold with an advance is part-paid once the
  // advance is in — and only then: its door collects the rest.
  const codPaymentStatus = resolveSubOrderPaymentStatus(order, subOrder);
  const codShippable =
    Boolean(automation.includeCod) &&
    isCod &&
    (codPaymentStatus === PAYMENT_STATUS.PENDING
      ? !isCodAdvanceOrder(order)
      : codPaymentStatus === PAYMENT_STATUS.PARTIALLY_PAID && codAdvancePaid(order));
  if (!paid && !codShippable) {
    return { eligible: false, reason: "not_paid" };
  }

  if (order.digitalOnly === true) {
    return { eligible: false, reason: "digital_only" };
  }
  // The courier can't deliver to the address; nothing ships until it is fixed.
  if (isAddressHoldOpen(order)) {
    return { eligible: false, reason: "address_hold" };
  }
  if (
    order.fulfillment?.method === "pickup" ||
    subOrder.fulfillment?.method === "pickup"
  ) {
    return { eligible: false, reason: "pickup" };
  }

  // Read from each line's customs snapshot, so callers pass lines resolved by
  // `withEffectiveCustoms` — a bank-transfer or older order carries no
  // snapshot on its physical lines, and would read as nothing to ship.
  if (!hasShippableItems(subOrder.items)) {
    return { eligible: false, reason: "nothing_shippable" };
  }

  const total = Number(order.total) || 0;
  if (
    typeof automation.minOrderValue === "number" &&
    automation.minOrderValue > 0 &&
    total < automation.minOrderValue
  ) {
    return { eligible: false, reason: "below_min_value" };
  }
  if (
    typeof automation.maxOrderValue === "number" &&
    automation.maxOrderValue > 0 &&
    total > automation.maxOrderValue
  ) {
    return { eligible: false, reason: "above_max_value" };
  }

  const restrict = automation.restrictToCountries || [];
  if (restrict.length > 0) {
    const country = String(order.shippingAddress?.country || "")
      .trim()
      .toUpperCase();
    if (!restrict.map((code) => code.toUpperCase()).includes(country)) {
      return { eligible: false, reason: "country_not_allowed" };
    }
  }

  // Already handled — by a human, an earlier sweep, or a worker currently
  // holding it. Re-queueing would buy a second label for one parcel.
  if (subOrder.trackingNumber) {
    return { eligible: false, reason: "already_shipped" };
  }
  const purchase = params.existingShipment?.purchase;
  // A `purchasing` claim whose worker died is not work in flight — it is a
  // parcel nobody is holding. Treating it as held is how one killed function
  // took a sub-order out of automation permanently.
  if (
    purchase?.state === "purchased" ||
    (purchase?.state === "purchasing" && !isPurchaseClaimStale(purchase))
  ) {
    return { eligible: false, reason: "already_shipped" };
  }

  return { eligible: true };
}
