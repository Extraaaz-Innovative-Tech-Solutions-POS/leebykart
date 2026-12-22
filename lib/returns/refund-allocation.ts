/**
 * What a refund was actually made of.
 *
 * A refund used to be one number. The ledger and the payout engine each had to
 * guess its composition, and both guessed the same way: prorate it across the
 * whole order. That is only ever right when the refund really is "X% of
 * everything" — and a return is the opposite, because a return is scoped to
 * particular items. On an 800 goods / 80 commission / 80 tax / 30 shipping
 * order refunded 880, the guess reversed 77.36 of the commission instead of
 * 80, left 2.64 of tax standing against a sale that came back, and clawed
 * 29.01 out of shipping income that was never refunded at all. On a split
 * order it was worse: the refund was spread across every consignment, so a
 * return of ONE vendor's item took money out of the other vendor's payable.
 *
 * So the composition travels with the refund instead of being re-derived. The
 * return request already computed it — `ReturnRequest.estimatedRefund` carries
 * the goods, tax and shipping split — and this module turns that into a
 * per-consignment allocation the posting rules can apply directly.
 *
 * Pure and free of database access, exactly as `lib/finance/postings.ts` is,
 * so the arithmetic is testable on its own.
 */

import { allocateMoney, quantizeToCurrency } from "@/lib/intl/money";
import { allocate } from "@/lib/finance/postings";
import { refundAdminFeeFor, type ReturnPolicy } from "@/lib/returns/return-policy";

/** One consignment's slice of a refund, split the way the sale was. */
export interface RefundAllocationShare {
  /** The consignment this slice belongs to; null for an order with no vendor. */
  vendorId: string | null;
  /** Goods, before the platform's cut is separated out of it. */
  merchandise: number;
  shipping: number;
  tax: number;
  duty: number;
  /**
   * This consignment's share of the store's service fee going back with the
   * refund, its tax included — beside the four parts, never inside them.
   * Absent when the refund gives none of the fee back.
   */
  serviceFee?: number;
  /**
   * The slice of its own commission the platform is KEEPING — the refund
   * administration fee, off by default.
   *
   * Recorded as what was kept rather than what was handed back, so it sums
   * across several refunds on one order and so an absent or zero value means
   * exactly what it did before the fee existed: the whole commission comes
   * back. The shopper is unaffected either way; the fee moves the cost of a
   * processed-then-reversed sale from the platform to the vendor who made it.
   */
  commissionRetained?: number;
}

/** The return-request item fields the allocation reads. */
interface ReturnAllocationItem {
  vendorId?: unknown;
  unitPrice?: number | null;
  quantityApproved?: number | null;
  quantityRequested?: number | null;
}

/** The `ReturnRequest.estimatedRefund` fields the allocation reads. */
interface ReturnRefundEstimateLike {
  itemsSubtotal?: number | null;
  tax?: number | null;
  shipping?: number | null;
  discountAdjustment?: number | null;
  /** Kept by the merchant out of the goods value. */
  restockingFee?: number | null;
  /** Charged for the return leg, also out of the goods value. */
  returnShippingFee?: number | null;
  /** The service fee coming back, its tax included — see `ReturnRefundEstimate`. */
  serviceFee?: number | null;
}

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Split `amount` across the consignments a return touches, in the proportions
 * the RETURN is made of.
 *
 * Still a proportional split — but of the returned goods, not of the order.
 * That distinction is the whole fix: refunding 880 of a 910 order now means
 * "all of these items, all of their tax, none of the delivery" rather than
 * "96.7% of everything the shopper bought".
 *
 * `amount` is what is actually being paid back, which can be less than the
 * estimate: an admin may refund part of an approved return, and a restocking
 * or return-shipping fee (both 0 today) would reduce it too. Scaling the
 * estimate's own weights to the real figure keeps the parts summing EXACTLY to
 * the money that left, whatever the rounding.
 *
 * Returns null when there is nothing trustworthy to say — no items, no value,
 * or a non-positive amount — and the caller then falls back to the old
 * proportional rule rather than posting a guess dressed up as a fact.
 */
export function allocateReturnRefund(params: {
  amount: number;
  currency: string;
  items: ReturnAllocationItem[];
  estimate: ReturnRefundEstimateLike;
  /**
   * `commission ÷ subtotal` per consignment, from the order. Needed only to
   * size the refund administration fee, so a caller with no fee configured can
   * leave it out.
   */
  commissionRatioByVendor?: ReadonlyMap<string, number>;
  policy?: Pick<ReturnPolicy, "refundAdminFeePercent" | "refundAdminFeeCap">;
  /**
   * The service fee each consignment still holds, by vendor id
   * (`loadServiceFeeLeft`). The fee a return gives back is the whole order's,
   * so it lands on every consignment holding some — the return's own seller
   * or not — and never past what each still holds. Omitted, it follows the
   * returned goods.
   */
  serviceFeeByVendor?: ReadonlyMap<string, number> | null;
}): RefundAllocationShare[] | null {
  const currency = String(params.currency || "").toUpperCase();
  if (!currency) return null;

  const amount = quantizeToCurrency(Math.max(0, num(params.amount)), currency);
  if (amount <= 0) return null;

  // Goods value per consignment, from the lines actually coming back.
  // `quantityApproved` is what the merchant agreed to take, so it wins over
  // what the shopper asked for; a line approved down to zero contributes
  // nothing rather than falling back to the requested figure.
  const byVendor = new Map<string, number>();
  const seen: string[] = [];
  for (const item of params.items || []) {
    const vendorId = item?.vendorId ? String(item.vendorId) : "";
    const quantity = Math.max(
      0,
      num(item?.quantityApproved ?? item?.quantityRequested),
    );
    const value = Math.max(0, num(item?.unitPrice)) * quantity;
    if (value <= 0) continue;
    if (!byVendor.has(vendorId)) {
      byVendor.set(vendorId, 0);
      seen.push(vendorId);
    }
    byVendor.set(vendorId, byVendor.get(vendorId)! + value);
  }
  if (seen.length === 0) return null;

  // The order-level discount already came off the goods when the estimate was
  // built, so it is netted here rather than carried as a part of its own —
  // the sale never posted a discount line either.
  //
  // Both fees come off the GOODS and nothing else. A restocking charge is the
  // merchant keeping part of the item's value, and a return-shipping charge is
  // a service they are selling; neither is a reason to hand the state less of
  // its tax back or to keep delivery the shopper is owed.
  const merchandise = Math.max(
    0,
    num(params.estimate?.itemsSubtotal) -
      num(params.estimate?.discountAdjustment) -
      Math.max(0, num(params.estimate?.restockingFee)) -
      Math.max(0, num(params.estimate?.returnShippingFee)),
  );
  const tax = Math.max(0, num(params.estimate?.tax));
  const shipping = Math.max(0, num(params.estimate?.shipping));
  const totalValue = seen.reduce((sum, id) => sum + byVendor.get(id)!, 0);

  // The service fee, as a weight of its own per consignment holding it.
  const feeAsked = Math.max(0, num(params.estimate?.serviceFee));
  const feeWeights = new Map<string, number>();
  if (feeAsked > 0) {
    const held = params.serviceFeeByVendor;
    if (held) {
      const heldTotal = [...held.values()].reduce((sum, value) => sum + Math.max(0, value), 0);
      const scale = heldTotal > feeAsked ? feeAsked / heldTotal : 1;
      for (const [vendorId, value] of held) {
        if (value > 0) feeWeights.set(vendorId, value * scale);
      }
    } else {
      for (const vendorId of seen) {
        feeWeights.set(vendorId, (feeAsked * byVendor.get(vendorId)!) / totalValue);
      }
    }
  }
  const feeVendors = [...feeWeights.keys()];
  const feeOnly = feeVendors.filter((vendorId) => !byVendor.has(vendorId));
  const feeTotal = feeVendors.reduce((sum, vendorId) => sum + feeWeights.get(vendorId)!, 0);
  if (merchandise + tax + shipping + feeTotal <= 0) return null;

  // Allocated across every part of every consignment in ONE call, so the
  // pieces sum exactly to `amount`. Four parts rounded independently drift by
  // a cent or two, and the cash posted then disagrees with the money that
  // actually left — see `allocate`.
  //
  // Tax and delivery follow the goods: a consignment holding 60% of the
  // returned value carries 60% of the tax coming back with it. The order's own
  // tax was apportioned the same way when the estimate was computed. The
  // service fee follows them, one weight per consignment holding it.
  const weights: number[] = [];
  for (const vendorId of seen) {
    const weight = byVendor.get(vendorId)! / totalValue;
    weights.push(merchandise * weight, shipping * weight, tax * weight, 0);
  }
  const feeAt = seen.length * 4;
  for (const vendorId of feeVendors) weights.push(feeWeights.get(vendorId)!);

  const parts = allocate(amount, weights, currency);
  const feeBack = (vendorId: string) => {
    const index = feeVendors.indexOf(vendorId);
    const value = index < 0 ? 0 : parts[feeAt + index] ?? 0;
    return value > 0 ? { serviceFee: value } : {};
  };

  // Sized from the commission each consignment's returned goods carry, then
  // held to the policy's cap for the RETURN as a whole. Capping each seller on
  // its own let a return to two sellers keep twice the ceiling the policy
  // names; the fee is shared out in proportion to what each would have paid.
  const adminFees = seen.map((vendorId, index) =>
    params.policy
      ? refundAdminFeeFor(
          (parts[index * 4] ?? 0) *
            (params.commissionRatioByVendor?.get(vendorId) ?? 0),
          { ...params.policy, refundAdminFeeCap: 0 },
        )
      : 0,
  );
  const adminFeeTotal = adminFees.reduce((sum, fee) => sum + fee, 0);
  const cap = params.policy?.refundAdminFeeCap ?? 0;
  const feeScale = cap > 0 && adminFeeTotal > cap ? cap / adminFeeTotal : 1;

  const shares: RefundAllocationShare[] = seen.map((vendorId, index) => {
    const merchandiseBack = parts[index * 4] ?? 0;
    const retained = quantizeToCurrency((adminFees[index] ?? 0) * feeScale, currency);

    return {
      vendorId: vendorId || null,
      merchandise: merchandiseBack,
      shipping: parts[index * 4 + 1] ?? 0,
      tax: parts[index * 4 + 2] ?? 0,
      duty: parts[index * 4 + 3] ?? 0,
      // Left off entirely when nothing was kept, so a store with no fee
      // configured writes exactly the record it wrote before the fee existed.
      ...(retained > 0 ? { commissionRetained: retained } : {}),
      ...feeBack(vendorId),
    };
  });
  // A consignment the return took no goods from still gives its share of the
  // fee back, as a row of that alone.
  for (const vendorId of feeOnly) {
    const back = feeBack(vendorId);
    if (!back.serviceFee) continue;
    shares.push({ vendorId: vendorId || null, merchandise: 0, shipping: 0, tax: 0, duty: 0, ...back });
  }
  return shares;
}

/** One order line the admin is refunding, and how much of it. */
interface OrderRefundLine {
  vendorId?: unknown;
  /** Unit price as the order recorded it. */
  price?: number | null;
  /** How many of that line this refund covers. */
  quantity?: number | null;
}

/**
 * Split a refund the admin described by hand, rather than one a return
 * described for them.
 *
 * The order-level refund form has no items behind it, so its refunds have
 * always been prorated across the whole sale — which is why refunding 880 of a
 * 910 order recorded 773.63 of goods and 29.01 of delivery instead of 800 and
 * nothing. Correct in total, unreadable per line, and it left the vendor
 * statement showing figures nobody could tie back to anything.
 *
 * Once the admin says WHAT the refund is for — these lines, this much of the
 * delivery — the split is a fact rather than an average. Delivery is carried
 * separately from goods because the two are refunded independently all the
 * time: the shopper keeps the item and is compensated for a late parcel, or
 * returns the goods while the courier's fee stands.
 *
 * Returns null when nothing was named, and the caller then prorates as before.
 */
export function allocateOrderRefund(params: {
  amount: number;
  currency: string;
  /** The lines being refunded. Zero-quantity lines contribute nothing. */
  lines: OrderRefundLine[];
  /** Delivery being handed back, across the order. */
  shipping?: number | null;
  /** `order.tax` and `order.subtotal`, to size the tax that follows the goods. */
  orderTax?: number | null;
  orderSubtotal?: number | null;
  /** Rated delivery per consignment, so a delivery-only refund lands right. */
  shippingByVendor?: ReadonlyMap<string, number>;
}): RefundAllocationShare[] | null {
  const currency = String(params.currency || "").toUpperCase();
  if (!currency) return null;

  const amount = quantizeToCurrency(Math.max(0, num(params.amount)), currency);
  if (amount <= 0) return null;

  const goodsByVendor = new Map<string, number>();
  const seen: string[] = [];
  const note = (vendorId: string) => {
    if (!goodsByVendor.has(vendorId)) {
      goodsByVendor.set(vendorId, 0);
      seen.push(vendorId);
    }
  };

  for (const line of params.lines || []) {
    const quantity = Math.max(0, num(line?.quantity));
    const value = Math.max(0, num(line?.price)) * quantity;
    if (value <= 0) continue;
    const vendorId = line?.vendorId ? String(line.vendorId) : "";
    note(vendorId);
    goodsByVendor.set(vendorId, goodsByVendor.get(vendorId)! + value);
  }

  // Delivery apportioned by what each consignment's delivery was RATED at, the
  // same split `decomposeOrder` uses. A consignment can be named by the
  // delivery alone, with none of its goods coming back.
  const shipping = Math.max(0, num(params.shipping));
  const shippingByVendor = new Map<string, number>();
  if (shipping > 0) {
    const rated = params.shippingByVendor;
    const ratedTotal = rated
      ? [...rated.values()].reduce((sum, value) => sum + Math.max(0, value), 0)
      : 0;
    if (rated && ratedTotal > 0) {
      for (const [vendorId, value] of rated) {
        const slice = (shipping * Math.max(0, value)) / ratedTotal;
        if (slice <= 0) continue;
        note(vendorId);
        shippingByVendor.set(vendorId, slice);
      }
    } else if (seen.length > 0) {
      // Nothing to weight delivery by, so it follows the goods.
      const goodsTotal = seen.reduce(
        (sum, id) => sum + goodsByVendor.get(id)!,
        0,
      );
      for (const vendorId of seen) {
        shippingByVendor.set(
          vendorId,
          goodsTotal > 0
            ? (shipping * goodsByVendor.get(vendorId)!) / goodsTotal
            : shipping / seen.length,
        );
      }
    }
  }

  if (seen.length === 0) return null;

  // Tax follows the goods, in the proportion the order charged it — the same
  // apportionment a return estimate makes.
  const orderSubtotal = Math.max(0, num(params.orderSubtotal));
  const orderTax = Math.max(0, num(params.orderTax));
  const taxRatio = orderSubtotal > 0 ? orderTax / orderSubtotal : 0;

  const weights: number[] = [];
  for (const vendorId of seen) {
    const goods = goodsByVendor.get(vendorId) ?? 0;
    weights.push(
      goods,
      shippingByVendor.get(vendorId) ?? 0,
      goods * taxRatio,
      0,
    );
  }
  if (weights.every((weight) => weight <= 0)) return null;

  const parts = allocate(amount, weights, currency);
  return seen.map((vendorId, index) => ({
    vendorId: vendorId || null,
    merchandise: parts[index * 4] ?? 0,
    shipping: parts[index * 4 + 1] ?? 0,
    tax: parts[index * 4 + 2] ?? 0,
    duty: parts[index * 4 + 3] ?? 0,
  }));
}

/**
 * A refund's split with part of the store's service fee named on it: `feePart`
 * spread over the consignments still holding the fee, by what each holds,
 * onto the rows the goods and delivery made — a consignment named by nothing
 * else gets a row of its own with no parts.
 */
export function withServiceFeeShares(
  allocation: RefundAllocationShare[] | null,
  feePart: number,
  heldByVendor: ReadonlyMap<string, number>,
  currency: string,
): RefundAllocationShare[] | null {
  const vendors = [...heldByVendor.entries()].filter(([, value]) => value > 0);
  if (!(feePart > 0) || vendors.length === 0) return allocation;
  const shares = allocateMoney(
    feePart,
    vendors.map(([, value]) => value),
    currency,
  );
  const rows = new Map<string, RefundAllocationShare>(
    (allocation ?? []).map((row) => [String(row.vendorId ?? ""), { ...row }]),
  );
  vendors.forEach(([vendorId], index) => {
    const share = shares[index] ?? 0;
    if (share <= 0) return;
    const row = rows.get(vendorId) ?? {
      vendorId: vendorId || null,
      merchandise: 0,
      shipping: 0,
      tax: 0,
      duty: 0,
    };
    row.serviceFee = quantizeToCurrency((row.serviceFee ?? 0) + share, currency);
    rows.set(vendorId, row);
  });
  return [...rows.values()];
}

/**
 * The same split, for a different amount.
 *
 * A refund row replaced by a smaller one — the part of a chargeback the
 * gateway still holds after giving some back — must fall on the same sellers,
 * in the same proportions, as the row it replaces. Prorating it again from the
 * order would move money between sellers that nothing moved. Every part is
 * scaled together and the rounding lands on the largest, so the shares always
 * add back up to `amount` exactly.
 */
export function scaleRefundAllocation(
  allocation: ReadonlyArray<RefundAllocationShare> | null | undefined,
  amount: number,
  currency: string,
): RefundAllocationShare[] | null {
  if (!allocation || allocation.length === 0) return null;
  // The service fee scales with the parts, so a refund split between the card
  // and store credit gives the same share of the fee back on each.
  const weights = allocation.flatMap((share) => [
    Math.max(0, Number(share.merchandise) || 0),
    Math.max(0, Number(share.shipping) || 0),
    Math.max(0, Number(share.tax) || 0),
    Math.max(0, Number(share.duty) || 0),
    Math.max(0, Number(share.serviceFee) || 0),
  ]);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0 || !(amount > 0)) return null;
  const parts = allocate(amount, weights, currency);
  const ratio = amount / total;
  return allocation.map((share, index) => {
    const retained = Number(share.commissionRetained || 0) * ratio;
    const serviceFee = parts[index * 5 + 4] ?? 0;
    return {
      vendorId: share.vendorId ?? null,
      merchandise: parts[index * 5] ?? 0,
      shipping: parts[index * 5 + 1] ?? 0,
      tax: parts[index * 5 + 2] ?? 0,
      duty: parts[index * 5 + 3] ?? 0,
      ...(retained > 0
        ? { commissionRetained: quantizeToCurrency(retained, currency) }
        : {}),
      ...(serviceFee > 0 ? { serviceFee } : {}),
    };
  });
}
