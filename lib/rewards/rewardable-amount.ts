import "server-only";
import { quantizeToCurrency } from "@/lib/intl/money";

/** The one line a reward is computed from. */
export interface RewardableOrderItemLike {
  price?: number;
  quantity?: number;
  /** Per-line discount, applied before any order-level discount. */
  lineDiscount?: { amount?: number } | null;
  /** This line's share of the coupon's goods discount. */
  couponDiscount?: number | null;
}

/** One seller's consignment, as `rewardableAmount` reads it. */
export interface RewardableSubOrderLike {
  vendorId?: unknown;
  status?: string | null;
  items?: ReadonlyArray<RewardableOrderItemLike | null | undefined> | null;
}

/** The order fields `rewardableAmount` reads. */
export interface RewardableOrderLike {
  currency?: string | null;
  subOrders?: ReadonlyArray<RewardableSubOrderLike | null | undefined> | null;
}

/**
 * The merchandise base every order-driven reward is computed from: loyalty
 * points today, affiliate commission and referral rewards from Phase 1 on.
 *
 * Each line's price times quantity, less its own line discount and its share
 * of an order coupon — never shipping, tax, duty or customs, which were
 * never the seller's sale and were never meant to earn anyone anything.
 * Lines belonging to a cancelled consignment are skipped entirely: goods
 * that were never sold earn no reward.
 *
 * `vendorId` narrows the sum to one seller's own lines; omitted, every
 * seller's — the same number split two ways, so a sub-order's commission and
 * the order's loyalty points can never be computed from different totals.
 */
export function rewardableAmount(
  order: RewardableOrderLike | null | undefined,
  options: { vendorId?: unknown } = {},
): number {
  const wanted =
    options.vendorId === undefined || options.vendorId === null
      ? null
      : String(options.vendorId);
  const currency = order?.currency || "USD";

  let total = 0;
  for (const sub of order?.subOrders || []) {
    if (!sub || sub.status === "cancelled") continue;
    if (wanted !== null && String(sub.vendorId ?? "") !== wanted) continue;

    for (const item of sub.items || []) {
      if (!item) continue;
      const lineTotal = Number(item.price || 0) * Number(item.quantity || 0);
      const lineDiscount = Number(item.lineDiscount?.amount || 0);
      const couponShare = Number(item.couponDiscount || 0);
      total += lineTotal - lineDiscount - couponShare;
    }
  }

  return quantizeToCurrency(Math.max(0, total), currency);
}

/** One seller's share of the merchandise base an order earned from. */
export interface RewardableAllocation {
  /** Null for a consignment recorded with no seller. */
  vendorId: unknown;
  rewardable: number;
}

/**
 * The merchandise base split by seller, for the consignments that were live
 * when the order earned — the same number {@link rewardableAmount} sums, kept
 * so that later it can be asked which sellers it came from.
 *
 * A refund is held against this: money handed back for a consignment that was
 * cancelled before the order earned never contributed to the points, so it
 * must not take any back. Without the split a refund of such a consignment was
 * read as a refund of the goods that did earn.
 */
export function rewardableAllocations(
  order: RewardableOrderLike | null | undefined,
): RewardableAllocation[] {
  const seen = new Set<string>();
  const allocations: RewardableAllocation[] = [];
  for (const sub of order?.subOrders || []) {
    if (!sub || sub.status === "cancelled") continue;
    const key = String(sub.vendorId ?? "");
    if (seen.has(key)) continue;
    seen.add(key);
    allocations.push({
      vendorId: sub.vendorId ?? null,
      rewardable: rewardableAmount(order, { vendorId: key }),
    });
  }
  return allocations;
}
