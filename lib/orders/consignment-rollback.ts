import { ORDER_STATUS } from "@/config/app.config";
import { audit, type AuditContext } from "@/lib/audit";
import { deriveOrderStatusFromSubOrders } from "@/lib/orders/order-status-apply";
import { ORDER_STATUS_RANK } from "@/lib/orders/order-status-workflow";
import { Order } from "@/models/order.model";
import { afterFinanceCommit, financeQuery, financeSession } from "@/lib/finance/transaction";

/**
 * Puts one shipped consignment back to processing: a parcel a rider could not
 * deliver and brought back to the branch (rider delivery, module spec §4,
 * "Back at branch"), which the store can now send again, refund or cancel.
 *
 * Nothing in the order actions walks a consignment backwards — consignments
 * only move forward, and an un-ship is "a decision for whoever is looking at it"
 * (lib/shipping/tracking-cascade.ts) — so this is its own narrow operation,
 * modelled on that cascade's guarded writes:
 *
 * - it changes the one consignment, and only while it is still `shipped`
 *   (a cancellation or delivery that landed first wins);
 * - it takes the order back to what its consignments now imply, since the
 *   roll-up never lowers an order by itself, and clears the order's shipped
 *   date with it;
 * - it tells the shopper nothing (they were told their rider could not
 *   deliver), moves no stock and posts nothing — a parcel that was never
 *   delivered changed no money;
 * - it leaves one audit row on the order.
 */
export async function returnConsignmentToProcessing(params: {
  orderId: unknown;
  subOrderId: unknown;
  audit: AuditContext;
  reason: string;
}): Promise<{ applied: boolean }> {
  const moved = await Order.updateOne(
    { _id: params.orderId },
    {
      $set: { "subOrders.$[so].status": ORDER_STATUS.PROCESSING },
      $unset: { "subOrders.$[so].shippedAt": "" },
    },
    { session: financeSession(), arrayFilters: [{ "so._id": params.subOrderId, "so.status": ORDER_STATUS.SHIPPED }] },
  );
  if (moved.modifiedCount === 0) return { applied: false };

  const order = await financeQuery(Order.findById(params.orderId))
    .select("status orderNumber subOrders.status")
    .lean<{ status?: string; orderNumber?: string; subOrders?: Array<{ status?: string }> } | null>();
  if (!order) return { applied: true };

  const implied = deriveOrderStatusFromSubOrders(order.subOrders);
  const current = String(order.status || "");
  if (
    implied &&
    implied !== current &&
    (ORDER_STATUS_RANK[implied] ?? 0) < (ORDER_STATUS_RANK[current] ?? 0)
  ) {
    await Order.updateOne({ _id: params.orderId, status: current }, { $set: { status: implied }, $unset: { shippedAt: "" } }, { session: financeSession() });
  }

  const writeAudit = async () => { await audit(params.audit, {
    action: "STATUS_CHANGE",
    resource: "order",
    resourceId: String(params.orderId),
    resourceName: order.orderNumber ? `Order #${order.orderNumber}` : undefined,
    changes: {
      before: { consignmentStatus: ORDER_STATUS.SHIPPED },
      after: { consignmentStatus: ORDER_STATUS.PROCESSING },
      fields: ["consignmentStatus"],
      summary: `A consignment came back to the branch and is processing again - ${params.reason}`,
    },
    metadata: { consignmentId: String(params.subOrderId) },
  }); };
  if (!afterFinanceCommit(writeAudit)) await writeAudit();
  return { applied: true };
}
