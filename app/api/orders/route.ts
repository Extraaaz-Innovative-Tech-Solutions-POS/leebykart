import { Order } from "@/models";
import { paginatedResponse } from "@/lib/api/response";
import { ApiError, handleApiError } from "@/lib/api/errors";
import { withApi } from "@/lib/api/handler";
import { parsePageLimit } from "@/lib/api/list-query";
import { sanitizeOrdersForCustomer } from "@/lib/orders/order-customer-view";
import {
  customerOrderSearchFilter,
  customerOrderStatusFilter,
} from "@/lib/orders/customer-order-list-query";
import { placedOrderMatch } from "@/lib/orders/order-payment-status";

/**
 * GET /api/orders
 * Get orders for the current user
 */
export const GET = withApi(
  { auth: "user" },
  async ({ request, session }) => {
    const searchParams = request.nextUrl.searchParams;
    const { page, limit, skip } = parsePageLimit(searchParams, {
      defaultLimit: 10,
      maxLimit: 100,
    });
    const status = searchParams.get("status");
    const type = searchParams.get("type");

    // A shopper's own order history, and an abandoned gateway checkout is not
    // part of it: they closed the tab at PayPal and were then shown a
    // "Pending" order for goods they never bought, with a Cancel button that
    // did nothing anyone needed.
    const query: Record<string, unknown> = {
      customerId: session.user.id,
      ...placedOrderMatch(),
    };

    // `in_progress` is every order still on its way, not a stored status.
    const statusFilter = customerOrderStatusFilter(status);
    if (statusFilter) {
      query.status = statusFilter;
    }
    // Order number or product name; `$nor` above is the only other operator.
    const searchFilter = customerOrderSearchFilter(searchParams.get("q"));
    if (searchFilter) {
      query.$or = searchFilter;
    }
    if (type === "preorders") {
      query.hasPreorder = true;
    } else if (type === "regular") {
      query.hasPreorder = { $ne: true };
    }

    const [orders, total] = await Promise.all([
      Order.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(query),
    ]);

    // Never the raw documents: every sub-order carries that vendor's
    // commission, earnings and payout schedule, and this endpoint answers to
    // the shopper.
    return paginatedResponse(
      await sanitizeOrdersForCustomer(orders),
      page,
      limit,
      total,
    );
  },
);

/**
 * POST /api/orders — retired.
 *
 * Orders are placed through the checkout (`/api/payments/checkout`, priced by
 * `prepareCheckout`), the one place an order's total is worked out. This
 * route priced cash-on-delivery orders a second time, on its own, and had
 * fallen out of step with that: no UI called it any more, yet a signed-in
 * shopper could still order through it around the checkout's rules — the
 * service fee among them (lib/checkout/service-fee.ts).
 */
export async function POST() {
  return handleApiError(
    new ApiError(
      "Orders are placed through checkout. Please check out from your cart.",
      410,
      "GONE",
    ),
  );
}
