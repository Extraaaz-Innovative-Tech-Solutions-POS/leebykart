import "server-only";

import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import { rtoScore } from "@/lib/extraaaz/logistics-core";
import { RTO_RISK } from "@/lib/extraaaz/policy";

const RETURNED = ["rto_in_transit", "rto_delivered"];

/** What the network already knows about this phone and pincode. */
async function signalsFor(order: Pick<NetworkOrderRecord, "_id" | "customer">) {
  const phone = (order.customer?.phone ?? "").replace(/\D/g, "").slice(-10);
  const pincode = order.customer?.address?.pincode ?? null;
  const [history, area] = await Promise.all([
    phone.length === 10
      ? NetworkOrder.aggregate<{ _id: string; n: number }>([
          { $match: { _id: { $ne: order._id }, "customer.phone": { $regex: `${phone}$` }, status: { $in: ["delivered", ...RETURNED] } } },
          { $group: { _id: "$status", n: { $sum: 1 } } },
        ])
      : Promise.resolve([]),
    pincode
      ? NetworkOrder.aggregate<{ _id: string; n: number }>([
          { $match: { "customer.address.pincode": pincode, status: { $in: ["delivered", ...RETURNED] } } },
          { $group: { _id: "$status", n: { $sum: 1 } } },
        ])
      : Promise.resolve([]),
  ]);
  const count = (rows: Array<{ _id: string; n: number }>, statuses: string[]) =>
    rows.filter((r) => statuses.includes(r._id)).reduce((s, r) => s + r.n, 0);
  const areaDelivered = count(area, ["delivered"]);
  const areaReturned = count(area, RETURNED);
  return {
    history: { delivered: count(history, ["delivered"]), rto: count(history, RETURNED) },
    pincodeRtoRate: areaDelivered + areaReturned >= 20 ? areaReturned / (areaDelivered + areaReturned) : null,
  };
}

/** Score an order unless staff have already set its score by hand. */
export async function scoreOrder(order: NetworkOrderRecord) {
  if (order.rtoScoreOverridden) return { score: order.rtoScore ?? 0, reasons: order.rtoReasons ?? [] };
  const result = rtoScore({
    payment: order.payment,
    totalPaise: order.totalPaise,
    phone: order.customer?.phone,
    pincode: order.customer?.address?.pincode,
    addressLine: [order.customer?.address?.line1, order.customer?.address?.line2].filter(Boolean).join(" "),
    ...(await signalsFor(order)),
  });
  await NetworkOrder.updateOne({ _id: order._id }, { $set: { rtoScore: result.score, rtoReasons: result.reasons } });
  return result;
}

export function rtoBand(score: number | null | undefined): "low" | "medium" | "high" {
  const s = score ?? 0;
  return s >= RTO_RISK.high ? "high" : s >= RTO_RISK.medium ? "medium" : "low";
}
