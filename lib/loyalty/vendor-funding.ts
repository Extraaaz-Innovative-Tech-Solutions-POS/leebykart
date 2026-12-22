import { allocateMoney, quantizeToCurrency } from "@/lib/intl/money";
import { orderLoyaltyApplied, type OrderStoreCredit } from "@/lib/store-credit/order-credit";

/**
 * Loyalty points a seller pays for.
 *
 * By default the store pays for the points a shopper spends: the seller is paid
 * as if the item sold for its full price. A store can let sellers fund them
 * (Settings → Loyalty), and a seller who opts in bears a share
 * of what points paid of THEIR goods, taken out of their payout. Commission
 * stays on the full price: the funded amount is a charge on the seller's side
 * of the sale, never a change to the sale itself, so returns, rewards,
 * affiliates and every discount rule read the order exactly as before.
 *
 * Pure and free of `server-only`: the checkout stamps the rule, the payout and
 * the ledger read the same arithmetic.
 *
 *  - The store's rule is frozen onto each consignment at checkout
 *    (`loyaltyFundedPercent`), so a later change moves no order already placed.
 *  - What points paid is shared over the consignments by their goods, because
 *    points pay for items only.
 *  - A seller never bears more than they earn on the goods. The share is held
 *    to the consignment's earnings, frozen at checkout (`loyaltyFundedCap`),
 *    and the store covers the rest: a seller can lose their margin on a sale
 *    the shopper paid for in points, but never ends up owing money for it.
 *  - When points go back with a refund, the seller whose goods came back is
 *    given their share back first, up to what points paid of their goods; what
 *    is left over goes to the other sellers, because the shopper no longer
 *    pays for their goods with it either. The seller of goods that stay sold
 *    is never charged more because someone else's goods were returned.
 */

export const DEFAULT_LOYALTY_VENDOR_SHARE_PERCENT = 100;
export const MIN_LOYALTY_VENDOR_SHARE_PERCENT = 1;
export const MAX_LOYALTY_VENDOR_SHARE_PERCENT = 100;

/** The store settings the rule reads — `orders` in the settings document. */
export interface LoyaltyVendorFundingSettingsLike {
  loyaltyVendorFundingEnabled?: boolean | null;
  loyaltyVendorSharePercent?: number | null;
}

export interface LoyaltyVendorFundingRule {
  /** Whether sellers may fund points at all. */
  enabled: boolean;
  /** The share of the points paid of their goods a funding seller bears, in percent. */
  percent: number;
}

export function loyaltyVendorFundingRule(
  orders?: LoyaltyVendorFundingSettingsLike | null,
): LoyaltyVendorFundingRule {
  const raw = Number(orders?.loyaltyVendorSharePercent);
  const percent =
    Number.isFinite(raw) && raw > 0
      ? Math.min(MAX_LOYALTY_VENDOR_SHARE_PERCENT, Math.max(MIN_LOYALTY_VENDOR_SHARE_PERCENT, Math.round(raw)))
      : DEFAULT_LOYALTY_VENDOR_SHARE_PERCENT;
  return { enabled: orders?.loyaltyVendorFundingEnabled === true, percent };
}

/**
 * The share a consignment's seller bears, frozen at checkout: the store's
 * percent when the store allows it and the seller opted in, nothing otherwise.
 * The store's own seller never funds its own promotion.
 */
export function loyaltyFundedPercentFor(
  rule: LoyaltyVendorFundingRule | null | undefined,
  vendor: { isDefault?: boolean | null; loyaltyFunding?: { enabled?: boolean | null } | null } | null | undefined,
): number {
  if (!rule?.enabled || !vendor || vendor.isDefault) return 0;
  return vendor.loyaltyFunding?.enabled === true ? rule.percent : 0;
}

interface FundingSubLike {
  vendorId?: unknown;
  subtotal?: number | null;
  couponDiscount?: number | null;
  /** The seller's share frozen at checkout, in percent. */
  loyaltyFundedPercent?: number | null;
  /**
   * What the seller earns on this consignment's goods, frozen at checkout: the
   * most their share can come to. Absent on orders placed before the cap, which
   * carry no limit.
   */
  loyaltyFundedCap?: number | null;
}

export interface LoyaltyFundingOrderLike {
  currency?: string | null;
  total?: number | null;
  storeCredit?: OrderStoreCredit | null;
  subOrders?: ReadonlyArray<FundingSubLike | null | undefined> | null;
}

export interface ConsignmentFunding {
  /** What points paid of this consignment's goods, in money. */
  points: number;
  /** The seller's share frozen at checkout, in percent; 0 when the store paid. */
  percent: number;
  /** What the seller bears of it, before any refund gave some back. */
  funded: number;
  /** True when the share was held to what the seller earns on the goods. */
  capped: boolean;
}

const money = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

function percentOf(sub: FundingSubLike | null | undefined): number {
  const percent = money(sub?.loyaltyFundedPercent);
  return percent > 0 ? Math.min(100, percent) : 0;
}

/** What the seller earns on the goods, frozen at checkout; null when no limit was recorded. */
function capOf(sub: FundingSubLike | null | undefined, currency: string): number | null {
  const raw = sub?.loyaltyFundedCap;
  if (raw === null || raw === undefined) return null;
  const cap = Number(raw);
  return Number.isFinite(cap) ? quantizeToCurrency(Math.max(0, cap), currency) : null;
}

/**
 * What points paid of each consignment, and how much of it the seller bears.
 *
 * Aligned with `order.subOrders`, empty slots included. The points are shared
 * over the consignments by goods after their own coupon slice — the weights the
 * ledger shares an order's goods by — and only for an order where points were
 * kept: a released hold paid for nothing.
 */
export function loyaltyFundingOf(order: LoyaltyFundingOrderLike): ConsignmentFunding[] {
  const subs = (order.subOrders ?? []).map((sub) => sub ?? null);
  const empty = subs.map(() => ({ points: 0, percent: 0, funded: 0, capped: false }));
  const currency = String(order.currency || "").toUpperCase();
  if (!currency || subs.length === 0) return empty;

  const total = Math.max(0, money(order.total));
  const applied = quantizeToCurrency(Math.min(orderLoyaltyApplied(order), total > 0 ? total : Infinity), currency);
  if (!(applied > 0)) return empty;

  const recordsCouponSplit = subs.some((sub) => typeof sub?.couponDiscount === "number");
  const weights = subs.map((sub) =>
    Math.max(0, money(sub?.subtotal) - (recordsCouponSplit ? Math.max(0, money(sub?.couponDiscount)) : 0)),
  );
  if (!weights.some((weight) => weight > 0)) return empty;

  const shares = allocateMoney(applied, weights, currency);
  return subs.map((sub, index) => {
    const points = shares[index] ?? 0;
    const percent = percentOf(sub);
    const share = percent > 0 ? quantizeToCurrency((points * percent) / 100, currency) : 0;
    const cap = capOf(sub, currency);
    const funded = cap === null ? share : Math.min(share, cap);
    return { points, percent, funded, capped: funded < share };
  });
}

/** A refund, as far as the points in it are concerned. */
export interface LoyaltyRefundEvent {
  id: string;
  /** What the refund put back as points, in money. Nothing for a refund that put none back. */
  restored: number;
  /**
   * Whose goods the refund was made of, by seller; null when it said nothing,
   * which shares what it restored over what is left of every consignment.
   */
  weights: ReadonlyArray<{ vendorId: unknown; weight: number }> | null;
}

export interface LoyaltyFundingReturns {
  /** Per consignment, as `loyaltyFundingOf` says before any refund. */
  base: ConsignmentFunding[];
  /** What each refund gave back to each seller, in order, aligned with `events`. */
  returned: number[][];
  /** What each seller still bears once every refund has been counted. */
  net: number[];
}

/**
 * What each refund gave back to the sellers who fund points.
 *
 * The refunds are folded oldest first, the way they happened. Each refund's
 * points are attributed to the consignments the refund was made of, up to what
 * points still pay of each; whatever is left goes over the other consignments
 * in proportion to what points still pay of them. A seller is given back their
 * share of the points attributed to their goods and never more than they bore.
 */
export function loyaltyFundingReturns(
  order: LoyaltyFundingOrderLike,
  events: ReadonlyArray<LoyaltyRefundEvent>,
): LoyaltyFundingReturns {
  const subs = (order.subOrders ?? []).map((sub) => sub ?? null);
  const base = loyaltyFundingOf(order);
  const currency = String(order.currency || "").toUpperCase();
  const q = (value: number) => quantizeToCurrency(value, currency || "USD");
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

  let remaining = base.map((row) => row.points);
  const returnedFunded = events.map(() => base.map(() => 0));
  const bornBack = base.map(() => 0);

  if (!currency || sum(remaining) <= 0) {
    return { base, returned: returnedFunded, net: base.map((row) => row.funded) };
  }

  events.forEach((event, eventIndex) => {
    const restored = Math.min(q(Math.max(0, money(event.restored))), q(sum(remaining)));
    if (!(restored > 0)) return;

    const take = remaining.map(() => 0);
    const named = event.weights
      ? subs.map((sub) => {
          const vendor = sub?.vendorId == null ? "" : String(sub.vendorId);
          return event.weights!
            .filter((entry) => String(entry.vendorId ?? "") === vendor && vendor !== "")
            .reduce((total, entry) => total + Math.max(0, money(entry.weight)), 0);
        })
      : null;

    if (named && named.some((weight) => weight > 0)) {
      const attributed = allocateMoney(restored, named, currency);
      attributed.forEach((amount, index) => {
        take[index] = Math.min(Math.max(0, amount), remaining[index] ?? 0);
      });
    }

    // What the goods the refund named did not take up is shared over what
    // points still pay of every consignment: they no longer pay for any of it.
    let spill = q(restored - sum(take));
    if (spill > 0) {
      const room = remaining.map((left, index) => Math.max(0, left - (take[index] ?? 0)));
      if (room.some((left) => left > 0)) {
        const spread = allocateMoney(Math.min(spill, q(sum(room))), room, currency);
        spread.forEach((amount, index) => {
          take[index] = (take[index] ?? 0) + Math.min(Math.max(0, amount), room[index] ?? 0);
        });
      }
      spill = 0;
    }

    remaining = remaining.map((left, index) => Math.max(0, q(left - (take[index] ?? 0))));
    base.forEach((row, index) => {
      if (!(row.percent > 0)) return;
      // A share held to the seller's earnings comes back in proportion to what
      // they bore, so the part the store covered is not given to the seller.
      const give = row.capped && row.points > 0
        ? q(((take[index] ?? 0) * row.funded) / row.points)
        : q(((take[index] ?? 0) * row.percent) / 100);
      // Never more than the seller bore: cents of rounding settle here.
      const back = Math.min(give, Math.max(0, q(row.funded - (bornBack[index] ?? 0))));
      returnedFunded[eventIndex]![index] = back;
      bornBack[index] = q((bornBack[index] ?? 0) + back);
    });
  });

  return {
    base,
    returned: returnedFunded,
    net: base.map((row, index) => Math.max(0, q(row.funded - (bornBack[index] ?? 0)))),
  };
}
