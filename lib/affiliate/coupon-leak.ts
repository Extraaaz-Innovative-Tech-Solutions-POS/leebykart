import "server-only";
import { Types } from "mongoose";
import { Order } from "@/models";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export interface AffiliateCouponLeakSignal {
  /** The affiliate's coupon orders in the last 30 days. */
  couponOrders: number;
  /** Of those, how many had a buyer with no link-attributed order of this affiliate's. */
  noClickOrders: number;
  /** `noClickOrders / couponOrders`, 0 when there is nothing to measure. */
  ratio: number;
}

/**
 * How much of an affiliate's coupon traffic looks like it came from a
 * coupon-aggregator site rather than their own audience.
 *
 * A raw `/r/CODE` click (`AffiliateClick`) carries no buyer identity — just
 * an IP hash and a visitor id, neither stored on the order it eventually
 * buys — so it cannot be joined to a specific coupon order's buyer. The
 * identity-bearing signal this program already has is the buyer's own order
 * history: a buyer who has NEVER had an order attributed to this affiliate
 * through a real `/r/CODE` click (`source: "link"`) looks like someone who
 * found the bare code somewhere else, not someone the affiliate actually
 * referred. That is the proxy this function measures.
 */
export async function computeAffiliateCouponLeakSignal(
  affiliateId: string | Types.ObjectId,
): Promise<AffiliateCouponLeakSignal> {
  const since = new Date(Date.now() - THIRTY_DAYS_MS);

  const couponOrders = await Order.find({
    "attribution.affiliateId": affiliateId,
    "attribution.source": "coupon",
    createdAt: { $gte: since },
  })
    .select("customerId guestEmail")
    .lean<Array<{ customerId?: unknown; guestEmail?: string }>>();

  if (couponOrders.length === 0) {
    return { couponOrders: 0, noClickOrders: 0, ratio: 0 };
  }

  const customerIds = [
    ...new Set(couponOrders.map((o) => o.customerId).filter(Boolean).map(String)),
  ];
  const guestEmails = [
    ...new Set(
      couponOrders
        .map((o) => o.guestEmail?.trim().toLowerCase())
        .filter((email): email is string => Boolean(email)),
    ),
  ];

  const linkBuyers = await Order.find({
    "attribution.affiliateId": affiliateId,
    "attribution.source": "link",
    $or: [
      ...(customerIds.length ? [{ customerId: { $in: customerIds } }] : []),
      ...(guestEmails.length ? [{ guestEmail: { $in: guestEmails } }] : []),
    ],
  })
    .select("customerId guestEmail")
    .lean<Array<{ customerId?: unknown; guestEmail?: string }>>();

  const linkCustomerIds = new Set(
    linkBuyers.map((o) => (o.customerId ? String(o.customerId) : "")).filter(Boolean),
  );
  const linkGuestEmails = new Set(
    linkBuyers.map((o) => o.guestEmail?.trim().toLowerCase()).filter(Boolean),
  );

  let noClickOrders = 0;
  for (const order of couponOrders) {
    const hasClick =
      (order.customerId && linkCustomerIds.has(String(order.customerId))) ||
      (order.guestEmail && linkGuestEmails.has(order.guestEmail.trim().toLowerCase()));
    if (!hasClick) noClickOrders++;
  }

  return {
    couponOrders: couponOrders.length,
    noClickOrders,
    ratio: noClickOrders / couponOrders.length,
  };
}
