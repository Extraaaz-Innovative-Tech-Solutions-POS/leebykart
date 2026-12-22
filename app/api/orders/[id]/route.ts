import {
  getOrderPayAmountDue,
  isOrderPayable,
  pushAdvanceGatewayOf,
  type PayableOrder,
} from "@/lib/payments/order-pay";
import { Order } from "@/models";
import { successResponse, notFoundResponse } from "@/lib/api/response";
import { AuthorizationError } from "@/lib/api/errors";
import { customerActor } from "@/lib/orders/audit-order";
import { cancelOrderForCustomer } from "@/lib/orders/customer-cancel";
import { withApi } from "@/lib/api/handler";
import { sanitizeOrderForCustomer } from "@/lib/orders/order-customer-view";
import {
  nonReturnableItemIndexes as loadNonReturnableItemIndexes,
  refundedQuantitiesByIndex,
  returnWindowClosedItemIndexes,
} from "@/lib/returns/return-plan";
import { loadOrderShipmentTracking } from "@/lib/orders/order-shipment-view";
import { loadOrderDeliveryViews, primaryDelivery } from "@/lib/orders/order-delivery-view";
import { riderChatsForOrder } from "@/lib/delivery/chat";
import { finalSaleItemIndexes } from "@/lib/returns/final-sale";
import { resolveReturnPolicy } from "@/lib/returns/return-policy";
import { getOrderReviewStates } from "@/lib/catalog/review-eligibility";
import { preorderAutoChargeAt } from "@/lib/orders/preorder-scope";
import {
  getPreorderBalanceDeadline,
  getPreorderBalanceDue,
  getPreorderPaidSoFar,
} from "@/lib/orders/order-payment-status";
import { resolvePreorderPolicy } from "@/lib/orders/preorder-gating";
import { getSettings } from "@/models/settings.model";
import { codAdvanceView } from "@/lib/orders/cod-advance-view";
import {
  assertCodBalanceUnbooked,
  codBalanceDue,
  isCodBalancePayable,
} from "@/lib/payments/cod-balance";
import * as z from "zod";
import { validateBody } from "@/lib/api/validate";

/**
 * GET /api/orders/[id]
 * Get a single order by ID
 */
const CustomerOrderUpdateSchema = z.object({
  status: z.string().max(50).optional(),
});

export const GET = withApi<{ id: string }>(
  { auth: "user" },
  async ({ params, session }) => {
    const { id } = params;
    const order = await Order.findOne({
      _id: id,
      customerId: session.user.id,
    }).lean();

    if (!order) {
      return notFoundResponse("Order");
    }

    // The same parcel view the public tracking page renders. Without it this
    // screen could only ever print a bare AWB — and on a single-vendor order,
    // where `sanitizeOrderForCustomer` deliberately returns no consignments,
    // it printed nothing at all: the signed-in customer saw strictly less
    // about their own parcel than someone typing the order number into the
    // public form.
    const [
      sanitized,
      tracking,
      reviewStates,
      nonReturnableItemIndexes,
      refundedByIndex,
      settings,
      deliveries,
      riderChats,
    ] = await Promise.all([
      sanitizeOrderForCustomer(order),
      loadOrderShipmentTracking({
        orderId: order._id,
        trackingNumber: order.trackingNumber,
        carrier: order.carrier,
      }),
      getOrderReviewStates(session.user.id, order),
      // Digital lines never come back, so the return form leaves them out.
      loadNonReturnableItemIndexes(order.items),
      // Nor units already refunded from the store's order screen, nor lines
      // whose window has closed: the form offered both, and the server
      // refused every one.
      refundedQuantitiesByIndex(order._id),
      getSettings(),
      // The store's own rider: the "Rider on the way" step, the rider's first
      // name and, to the shopper only, the code to give them.
      loadOrderDeliveryViews({ orderId: order._id, showCode: true }),
      // The chats with the riders who carry it, open ones first: "Chat with
      // Karim" on the page. A side feature: the order still shows without them.
      riderChatsForOrder(session.user.id, String(order._id))
        .then((chats) => [...chats].sort((a, b) => Number(b.canSend) - Number(a.canSend)))
        .catch(() => []),
    ]);

    // These are computed here rather than in the browser because the
    // sanitizer deliberately strips sub-order items — the very lines that say
    // which part of the balance belongs to a cancelled consignment — and the
    // grace period lives in store settings the shopper never sees.
    const preorderBalance = order.hasPreorder
      ? await (async () => {
          const deadline = getPreorderBalanceDeadline(
            order,
            resolvePreorderPolicy(settings.preorder).expiryGraceDays,
          );
          return {
            preorderBalanceDue: getPreorderBalanceDue(order),
            preorderPaidSoFar: getPreorderPaidSoFar(order),
            preorderBalanceDeadline: deadline ? deadline.toISOString() : undefined,
            // When the saved card may be charged — on or after, never before.
            preorderAutoChargeAt: preorderAutoChargeAt(order)?.toISOString(),
          };
        })()
      : null;

    // Cash on delivery with part paid online: the advance, and what the
    // courier still collects.
    const codAdvanceSummary = codAdvanceView(order, settings.general?.defaultCurrency);
    // And the rest of it, payable online until the order is booked with a
    // courier (lib/payments/cod-balance.ts).
    const codBalancePayDue = isCodBalancePayable(order)
      ? await assertCodBalanceUnbooked(order)
          .then(() => codBalanceDue(order, settings.general?.defaultCurrency))
          .catch(() => 0)
      : 0;
    // Its advance still owed on a mobile-money prompt: the prompt, sent again.
    const pushAdvanceGateway = pushAdvanceGatewayOf(order as PayableOrder);
    const codAdvancePushDue =
      pushAdvanceGateway && isOrderPayable(order as PayableOrder)
        ? { gateway: pushAdvanceGateway, amount: getOrderPayAmountDue(order as PayableOrder) }
        : null;

    return successResponse({
      ...sanitized,
      ...(preorderBalance ?? {}),
      ...(codAdvanceSummary ? { codAdvanceSummary } : {}),
      ...(codBalancePayDue > 0 ? { codBalancePayDue } : {}),
      ...(codAdvancePushDue ? { codAdvancePushDue } : {}),
      reviewStates,
      nonReturnableItemIndexes,
      // Sold as final sale: shown, and never offered for a return.
      finalSaleItemIndexes: finalSaleItemIndexes(order.items),
      refundedQuantities: Object.fromEntries(refundedByIndex),
      returnClosedItemIndexes: returnWindowClosedItemIndexes(
        order as Parameters<typeof returnWindowClosedItemIndexes>[0],
        settings,
      ),
      // Off, the store takes returns through its team (R6): the page says so
      // instead of offering the form.
      returnsSelfServe: resolveReturnPolicy(settings).selfServe,
      trackingUrl: tracking.primary.trackingUrl,
      trackingEvents: tracking.primary.events,
      trackingException: tracking.primary.exception,
      // On the order and, on a split order, on each consignment: the sanitizer
      // leaves a single-seller order with no consignments to hang it on.
      delivery: primaryDelivery(deliveries) ?? undefined,
      riderChats,
      subOrders: sanitized.subOrders.map((consignment) => {
        const parcel = tracking.forTrackingNumber(
          consignment.trackingNumber,
          consignment.carrier,
        );
        return {
          ...consignment,
          carrier: consignment.carrier || parcel.carrierName,
          trackingUrl: parcel.trackingUrl,
          events: parcel.events,
          exception: parcel.exception,
          delivery: consignment._id ? deliveries.get(String(consignment._id)) : undefined,
        };
      }),
    });
  },
);

/**
 * PUT /api/orders/[id]
 * Update order (customer can only cancel pending orders)
 */
export const PUT = withApi<{ id: string }>(
  { auth: "user" },
  async ({ request, params, session }) => {
    const { id } = params;
    const body = await validateBody(request, CustomerOrderUpdateSchema);

    // Customers can only cancel pending orders. The whole cascade — status,
    // stock, quota, coupon, audit, refund — lives in `cancelOrderForCustomer`,
    // shared with the guest cancel a pre-order's manage link offers, so the two
    // can never disagree about what a cancellation does.
    if (body.status === "cancelled") {
      const result = await cancelOrderForCustomer({
        orderFilter: { _id: id, customerId: session.user.id },
        auditContext: customerActor(request, session),
        createdBy: session.user.id,
      });
      if (!result) return notFoundResponse("Order");

      return successResponse({
        ...(await sanitizeOrderForCustomer(result.order.toObject())),
        ...(result.refund ? { refund: result.refund } : {}),
      });
    }

    // Anything but a cancel is refused — but only for an order this shopper
    // actually owns, so the answer never confirms that someone else's exists.
    const owned = await Order.exists({ _id: id, customerId: session.user.id });
    if (!owned) return notFoundResponse("Order");
    throw new AuthorizationError("You can only cancel pending orders");
  },
);

