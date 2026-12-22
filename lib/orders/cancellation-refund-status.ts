import "server-only";

import { Order } from "@/models/order.model";
import { PaymentTransaction } from "@/models/payment-transaction.model";
import { PAYMENT_STATUS } from "@/config/app.config";
import {
  afterFinanceCommit,
  financeTransaction,
} from "@/lib/finance/transaction";
import {
  gatewayRefundSettled,
  refundRowLegIds,
} from "@/lib/orders/refund-gateway-status";
import { hasUncollectedBalance } from "@/lib/orders/order-payment-status";
import {
  isConsignmentCollected,
  type PostingOrder,
} from "@/lib/finance/postings";

/** A pending receipt reserves headroom, but is not proof that money arrived. */
export async function refreshCancellationPaymentStatus(
  orderId: unknown,
): Promise<void> {
  const { getOrderRefundCeiling } = await import(
    "@/lib/orders/preorder-cancel-refund"
  );
  await financeTransaction("Settle cancellation payment status", async () => {
    const order = await Order.findById(orderId).lean();
    if (!order) return;
    const cashDue = (order.subOrders || []).some(
      (sub: { status?: string; paymentStatus?: string }) =>
        sub.status !== "cancelled" &&
        !isConsignmentCollected({ ...order, _id: undefined } as PostingOrder, {
          paymentStatus: sub.paymentStatus,
        }),
    );
    if (cashDue) return;
    const [summary] = await PaymentTransaction.aggregate([
      { $match: { orderId: order._id, type: "refund", status: "succeeded" } },
      { $group: { _id: null, amount: { $sum: "$grossAmount" } } },
    ]);
    const delivered = Number(summary?.amount || 0);
    const waiting = await PaymentTransaction.exists({
      orderId,
      type: "refund",
      status: "pending",
      "metadata.cancellationRefund": true,
    });
    const ceiling = getOrderRefundCeiling({
      ...order,
      currency: order.currency || "USD",
    });
    const balanceDue = hasUncollectedBalance(order);
    const paymentStatus =
      delivered > 0
        ? balanceDue
          ? PAYMENT_STATUS.PARTIALLY_PAID
          : !waiting && ceiling > 0 && delivered >= ceiling - 0.01
            ? PAYMENT_STATUS.REFUNDED
            : PAYMENT_STATUS.PARTIALLY_REFUNDED
        : [PAYMENT_STATUS.REFUNDED, PAYMENT_STATUS.PARTIALLY_REFUNDED].includes(
              order.paymentStatus as "refunded" | "partially_refunded",
            )
          ? Number(order.preorderOutstandingAmount || 0) > 0 ||
            Number(order.posBalanceDue || 0) > 0
            ? PAYMENT_STATUS.PARTIALLY_PAID
            : PAYMENT_STATUS.PAID
          : order.paymentStatus;
    if (paymentStatus !== order.paymentStatus)
      await Order.updateOne(
        { _id: orderId, paymentStatus: order.paymentStatus },
        { $set: { paymentStatus } },
      );
  });
}

type Report = {
  id?: unknown;
  gatewayProvider?: string;
  gatewayStatus?: string;
  amount?: number;
  gatewayCurrency?: string;
};

/** Finish exactly the receipt the provider accepted; a replay cannot create another refund. */
export async function settleCancellationRefundsOnGatewayReports(
  orderId: unknown,
  reports: ReadonlyArray<Report>,
): Promise<void> {
  const sent = reports.filter(
    (report) =>
      report.id &&
      gatewayRefundSettled(report.gatewayProvider, report.gatewayStatus),
  );
  if (sent.length === 0) return;
  const candidates = await PaymentTransaction.find({
    orderId,
    type: "refund",
    status: "pending",
    "metadata.cancellationRefund": true,
  })
    .select("_id metadata.cancellationRefund")
    .lean();
  if (!candidates.some((row) => row.metadata?.cancellationRefund === true))
    return;
  await financeTransaction("Confirm cancellation refund", async () => {
    const rows = await PaymentTransaction.find({
      orderId,
      type: "refund",
      status: "pending",
      "metadata.cancellationRefund": true,
    }).lean();
    for (const row of rows) {
      if (
        row.metadata?.settlement?.required &&
        !row.metadata.settlement.settledAt
      )
        continue;
      if (
        (row.metadata?.awaitingGatewayRefunds as unknown[] | undefined)?.length
      )
        continue;
      const failed = new Set<string>(
        (row.metadata?.failedGatewayRefundIds as string[] | undefined) || [],
      );
      const legs = refundRowLegIds(row).filter((id) => !failed.has(id));
      const expected = row.metadata?.cancellationGatewayRefunds as
        | Array<{ id: string; provider: string; amount: number }>
        | undefined;
      const before = new Set<string>(
        (row.metadata?.gatewayRefundsSettled as string[] | undefined) || [],
      );
      for (const report of sent) {
        const leg = expected?.find((entry) => entry.id === String(report.id));
        if (
          legs.includes(String(report.id)) &&
          (!report.gatewayCurrency ||
            report.gatewayCurrency.toUpperCase() === row.currency) &&
          (!report.gatewayProvider ||
            (leg?.provider || row.provider) === report.gatewayProvider) &&
          (report.amount === undefined ||
            Math.abs(report.amount - (leg?.amount ?? row.grossAmount)) <
              0.000001)
        )
          before.add(String(report.id));
      }
      if (before.size === 0) continue;
      const complete = legs.length > 0 && legs.every((id) => before.has(id));
      const updated = await PaymentTransaction.findOneAndUpdate(
        { _id: row._id, status: "pending" },
        {
          $set: {
            "metadata.gatewayRefundsSettled": [...before],
            ...(complete
              ? { status: "succeeded", "metadata.refundConfirmed": true }
              : {}),
          },
        },
      );
      if (!updated || !complete) continue;
      const tipped = row.metadata?.riderTip as
        | { subOrderId?: string }
        | undefined;
      if (tipped?.subOrderId) {
        await Order.updateOne(
          { _id: orderId },
          {
            $set: { "subOrders.$[sub].tipRefundedAt": new Date() },
            $unset: { "subOrders.$[sub].tipRefundClaimedAt": "" },
          },
          {
            arrayFilters: [
              {
                "sub._id": tipped.subOrderId,
                "sub.tipPaidAt": { $exists: false },
              },
            ],
          },
        );
        const { clearTipHeldFlag } = await import("@/lib/delivery/tip-flag");
        await clearTipHeldFlag(orderId);
      }
      afterFinanceCommit(async () => {
        const { postRefundSafely } = await import("@/lib/finance/post-events");
        postRefundSafely({
          orderId,
          amount: row.grossAmount,
          refundId: row._id,
        });
        const { onOrderRefundsChanged } = await import(
          "@/lib/rewards/order-rewards"
        );
        await onOrderRefundsChanged(String(orderId));
      });
    }
    await refreshCancellationPaymentStatus(orderId);
  });
}
