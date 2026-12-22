import { ORDER_STATUS } from "@/config/app.config";

/**
 * A parcel that went out and came back undelivered — refused at the door,
 * nobody home, a wrong address. Couriers call it RTO (return to origin).
 *
 * Until this existed a courier's "returned" only wrote an exception on the
 * shipment: the consignment stayed `shipped`, a cash-on-delivery order stayed
 * unpaid for ever, nothing went back on the shelf, and any money taken in
 * advance had no way back to the shopper. The rules live here, free of
 * `server-only` and of the database, so the order page, the API and the
 * tracking cascade read one answer.
 */

/** Who said the parcel is coming back. */
export const RETURN_TO_SENDER_REPORTERS = ["carrier", "rider", "staff"] as const;
export type ReturnToSenderReporter = (typeof RETURN_TO_SENDER_REPORTERS)[number];

/**
 * What the store did with the parcel once it was back: send it again, or call
 * the consignment off — stock back on the shelf, money back to the shopper.
 * Or `partial`: the courier reports the customer kept part of a cash parcel
 * and paid for that part only — the parcel is delivered, the door's cash is
 * what the courier says it collected, and the rest is never asked for.
 */
export const RETURN_TO_SENDER_OUTCOMES = ["reship", "cancel", "partial"] as const;
export type ReturnToSenderOutcome = (typeof RETURN_TO_SENDER_OUTCOMES)[number];

export type ReturnToSenderState = {
  reportedAt?: Date | string | null;
  reportedBy?: string | null;
  outcome?: string | null;
  resolvedAt?: Date | string | null;
} | null;

/**
 * Whether staff can close this consignment as returned to sender now.
 *
 * Only a parcel that left and was not delivered: one still in the warehouse is
 * cancelled the ordinary way, and a delivered one is a customer return. A
 * report from the carrier is not required — staff often hear first, from the
 * courier's own panel. A record left by an earlier trip (the parcel came back
 * once, was sent again, and is out once more) does not stand in the way: each
 * trip out is its own.
 */
export function canResolveReturnToSender(subOrder: {
  status?: string | null;
  returnToSender?: ReturnToSenderState;
}): boolean {
  return String(subOrder.status || "") === ORDER_STATUS.SHIPPED;
}

/** Whether this trip out has been reported coming back and nobody has closed it yet. */
export function isReturnToSenderOpen(subOrder: {
  status?: string | null;
  returnToSender?: ReturnToSenderState;
}): boolean {
  return (
    canResolveReturnToSender(subOrder) &&
    Boolean(subOrder.returnToSender?.reportedAt) &&
    !subOrder.returnToSender?.resolvedAt
  );
}
