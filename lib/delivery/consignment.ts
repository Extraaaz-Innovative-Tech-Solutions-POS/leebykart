import { ConflictError, NotFoundError } from "@/lib/api/errors";
import { ORDER_STATUS } from "@/config/app.config";
import type { AuditContext } from "@/lib/audit";
import { DELIVERY_ATTESTED_BY } from "@/lib/orders/delivery-attestation";
import { changeConsignmentStatus, orderActionReason, type OrderActor } from "@/lib/orders/order-actions";
import { advanceOrderStatusTo, ORDER_STATUS_RANK } from "@/lib/orders/order-status-workflow";
import type { IDeliveryJob } from "@/models/delivery-job.model";
import { Order } from "@/models/order.model";
import { orderCancelledError } from "./cancellation";
import { financeSession } from "@/lib/finance/transaction";

/** The audit context for something a rider did through the Rider app. */
export function riderAuditContext(riderId: unknown, path: string): AuditContext {
  return {
    userId: String(riderId),
    userRole: "rider",
    origin: { method: "POST", path },
  };
}

type ConsignmentJob = Pick<IDeliveryJob, "_id" | "orderId" | "subOrderId" | "vendorId" | "riderId">;

/**
 * Moves the job's consignment forward to `shipped` or `delivered` through the
 * order actions (the one path for every status change), one legal step at a
 * time: a rider who picks up a parcel the store never moved past `pending`
 * takes it through `processing` on the way. Safe to call twice and when the
 * consignment is already there or beyond.
 *
 * - The consignment is found by its own id, and read again before each step
 *   (`changeConsignmentStatus` takes a hydrated order and mutates it).
 * - A cancelled consignment is refused (`ORDER_CANCELLED`).
 * - If somebody else moves the order between the read and the write, the
 *   order is read again rather than failing.
 * - `quiet` sends the shopper no "order shipped" message: the rider's own
 *   message (delivery code, rider's name) says it. A delivery is not quiet at
 *   its last step, so the shopper hears "delivered" once.
 *
 * Anything the order code refuses (a gateway order not paid, an address on
 * hold) is thrown as it is, for the caller to turn into an answer.
 */
export async function moveConsignment(
  job: ConsignmentJob,
  target: typeof ORDER_STATUS.SHIPPED | typeof ORDER_STATUS.DELIVERED,
  options: { path: string; quiet?: boolean },
): Promise<void> {
  const actor: OrderActor = { userId: String(job.riderId) };
  const goal = ORDER_STATUS_RANK[target];

  for (let step = 0; step < 4; step += 1) {
    const query = Order.findById(job.orderId);
    const session = financeSession();
    if (session) query.session(session);
    const order = await query;
    if (!order) throw new NotFoundError("Order");
    const index = order.subOrders.findIndex((sub: { _id: unknown }) => String(sub._id) === String(job.subOrderId));
    if (index < 0) throw new NotFoundError("Consignment");

    const current = String(order.subOrders[index].status);
    if (order.status === ORDER_STATUS.CANCELLED || current === ORDER_STATUS.CANCELLED) throw orderCancelledError();
    if ((ORDER_STATUS_RANK[current] ?? 0) >= goal) return;

    const next = advanceOrderStatusTo(current, target)?.[0];
    if (!next) {
      throw new ConflictError("This consignment cannot move on from where it is.", { reason: "NOT_DISPATCHABLE" });
    }
    try {
      await changeConsignmentStatus({
        order,
        subOrderIndex: index,
        change: {
          status: next.to,
          ...(next.to === ORDER_STATUS.DELIVERED ? { attestedBy: DELIVERY_ATTESTED_BY.RIDER } : {}),
        },
        actor,
        vendor: { id: String(job.vendorId) },
        audit: riderAuditContext(job.riderId, options.path),
        quiet: options.quiet || next.to !== target,
        session,
      });
    } catch (error) {
      if (!session && orderActionReason(error) === "order_state_changed") continue;
      throw error;
    }
  }
  throw new ConflictError("The order changed while recording the delivery. Retry the delivery.", { reason: "JOB_CHANGED" });
}
