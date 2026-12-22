import "server-only";
import { financeQuery } from "@/lib/finance/transaction";
import { orderFeesTotal } from "@/lib/checkout/service-fee";
import { Order } from "@/models";
import {
  fetchRefundTotalsByOrder,
  emptyRefundBreakdown,
} from "@/lib/vendors/vendor-earnings";
import { quantizeToCurrency, roundMoney } from "@/lib/intl/money";
import {
  rewardableAmount,
  type RewardableSubOrderLike,
} from "@/lib/rewards/rewardable-amount";

/**
 * The merchandise value refunded off an order (or one vendor's slice of it),
 * from the same refund rows a vendor payout reads.
 *
 * A return that recorded what came back (`PaymentTransaction.refundAllocation`)
 * is counted exactly as recorded — `fetchRefundTotalsByOrder`'s
 * `merchandiseByVendor`. A refund that recorded nothing has no vendor to
 * read, so its dollar amount is prorated across the rewardable base the same
 * way `payableRatioFor` prorates an unallocated refund across a payout: by
 * its share of the order's total.
 *
 * Built from `PaymentTransaction` rows with `status: "succeeded"` only, so a
 * refund later reversed (its row flipped to `"failed"`) drops out on its
 * own — nothing here needs to subtract it back out a second time.
 */
export async function refundedMerchandise(
  orderId: string,
  options: {
    vendorId?: unknown;
    /**
     * Count only the goods refunded for these sellers. An order remembers which
     * sellers it earned from (`loyalty.allocations`); what was refunded for a
     * consignment cancelled before the order earned never counted toward its
     * points, so it must not be counted against them either.
     */
    onlyVendorIds?: ReadonlyArray<string>;
    /**
     * The base to prorate a refund that recorded no allocation across, instead
     * of the order's base as it reads today. A consignment cancelled after the
     * order earned would otherwise shrink the base the points were measured
     * against.
     */
    base?: number;
  } = {},
): Promise<number> {
  const order = await financeQuery(Order.findById(orderId))
    .select("total currency subOrders fees")
    .lean<{
      total?: number;
      currency?: string;
      subOrders?: RewardableSubOrderLike[];
      fees?: Array<{ amount?: number | null; tax?: number | null }>;
    } | null>();
  if (!order) return 0;

  const wanted =
    options.vendorId === undefined || options.vendorId === null
      ? null
      : String(options.vendorId);
  const currency = order.currency || "USD";

  const breakdown =
    (await fetchRefundTotalsByOrder([orderId])).get(String(orderId)) ??
    emptyRefundBreakdown();

  const only = options.onlyVendorIds ? new Set(options.onlyVendorIds) : null;
  let allocated = 0;
  if (wanted !== null) {
    allocated = Math.max(0, breakdown.merchandiseByVendor.get(wanted) || 0);
  } else {
    for (const [vendorId, amount] of breakdown.merchandiseByVendor) {
      if (only && !only.has(vendorId)) continue;
      allocated += Math.max(0, amount);
    }
  }

  // The store's service fee is in `total` but bought no goods: an unitemised
  // refund is a share of what is left without it.
  const orderTotal = Math.max(0, Number(order.total || 0) - orderFeesTotal(order));
  const unallocatedRatio =
    orderTotal > 0
      ? Math.min(1, Math.max(0, breakdown.unallocated / orderTotal))
      : 0;
  const base =
    options.base ?? rewardableAmount(order, { vendorId: wanted ?? undefined });
  const unallocatedShare = roundMoney(base * unallocatedRatio);

  return quantizeToCurrency(allocated + unallocatedShare, currency);
}
