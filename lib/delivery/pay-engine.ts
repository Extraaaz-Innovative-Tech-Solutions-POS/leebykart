import { quantizeToCurrency } from "@/lib/intl/money";
import type { IRiderPayPlan, IRiderPayTarget } from "@/models/settings.model";

/**
 * The rider pay calculation (module spec §7): one function for the expected
 * pay shown before pickup, the actual pay posted at delivery, and the
 * settings preview — the same formula everywhere, so what a rider is shown
 * is always what they are paid.
 *
 *   pay = fixed + commission% × base + per-km × (km − included km)
 *   then raised to the plan's minimum or lowered to its maximum
 *
 * `base` is the parcel's delivery charge, or its order value when the plan's
 * commission is on that; both without tax. A zone the plan has its own rates
 * for replaces the plan's fixed, commission or per-km rate for jobs in that
 * zone. Salary and targets are not per delivery: the daily pay run
 * (pay-run.ts) pays them.
 */
export interface RiderPayBreakdown {
  fixed: number;
  commission: number;
  distance: number;
  total: number;
}

export interface RiderPayInput {
  /** Road distance in km; absent when it could not be resolved at all. */
  distanceKm?: number;
  /** This parcel's delivery charge, without tax. */
  deliveryCharge: number;
  /** This parcel's order value (its items), without tax: the commission base for a plan on order value. */
  orderValue?: number;
  currency: string;
  /** The delivery zone the job fell in. */
  zoneId?: string | null;
}

/**
 * What the rider was already paid for earlier parcels of the same drop (the
 * same order, delivered by the same rider). The fixed and distance parts are
 * paid once for a drop and the commission on each parcel; the minimum and
 * maximum apply to the drop as a whole (module spec §7, "One drop, one fixed
 * part").
 */
export interface PaidDrop {
  /** Everything posted for the drop's earlier parcels. */
  paid: number;
  /** Their fixed and distance parts. */
  fixedAndDistance: number;
  /** The commission earned on them. */
  commission: number;
}

export interface RiderPayRates {
  fixed: number;
  commissionPercent: number;
  perKm: number;
}

/** The plan's rates for a job in this zone: the zone's own where it sets one, the plan's otherwise. */
export function ratesFor(plan: IRiderPayPlan, zoneId?: string | null): RiderPayRates {
  const zone = zoneId ? plan.zoneRates?.find((rate) => rate.zoneId === zoneId) : undefined;
  return {
    fixed: zone?.fixed ?? plan.fixed ?? 0,
    commissionPercent: zone?.commissionPercent ?? plan.commissionPercent ?? 0,
    perKm: zone?.perKm ?? plan.perKm ?? 0,
  };
}

function withinBounds(total: number, plan: IRiderPayPlan): number {
  let bounded = total;
  if (typeof plan.minimum === "number" && bounded < plan.minimum) bounded = plan.minimum;
  if (typeof plan.maximum === "number" && bounded > plan.maximum) bounded = plan.maximum;
  return Math.max(0, bounded);
}

export function calculateRiderPay(
  plan: IRiderPayPlan,
  input: RiderPayInput,
  drop?: PaidDrop,
): RiderPayBreakdown {
  const rates = ratesFor(plan, input.zoneId);
  const base = Math.max(0, (plan.commissionBase === "order_value" ? input.orderValue : input.deliveryCharge) || 0);
  const commission = (Math.max(0, rates.commissionPercent) / 100) * base;

  if (drop) {
    // A further parcel of a drop already paid: its commission only, topped up
    // or cut so the drop as a whole lands inside the plan's minimum and maximum.
    const dropTotal = withinBounds(drop.fixedAndDistance + drop.commission + commission, plan);
    return finish({ fixed: 0, commission, distance: 0, total: Math.max(0, dropTotal - drop.paid) }, input.currency);
  }

  if (input.distanceKm === undefined) {
    // No route, no address, nothing to charge a distance against: the plan's
    // own fallback is paid instead, and the job is left flagged for a
    // dispatcher (module spec §7).
    const distance = Math.max(0, plan.distanceFallbackAmount || 0);
    return finish({ fixed: 0, commission: 0, distance, total: withinBounds(distance, plan) }, input.currency);
  }

  const fixed = Math.max(0, rates.fixed);
  const billableKm = Math.max(0, input.distanceKm - Math.max(0, plan.includedKm || 0));
  const distance = Math.max(0, rates.perKm) * billableKm;
  return finish({ fixed, commission, distance, total: withinBounds(fixed + commission + distance, plan) }, input.currency);
}

/**
 * Every part in the currency's own units, as the app shows each one: 10% of 6
 * is 0.6, not the 0.6000000000000001 the float makes it. The total is taken
 * from the unrounded parts.
 */
function finish(breakdown: RiderPayBreakdown, currency: string): RiderPayBreakdown {
  return {
    fixed: quantizeToCurrency(breakdown.fixed, currency),
    commission: quantizeToCurrency(breakdown.commission, currency),
    distance: quantizeToCurrency(breakdown.distance, currency),
    total: quantizeToCurrency(Math.max(0, breakdown.total), currency),
  };
}

/** What a failed attempt pays, and what bringing a parcel back to the branch pays (default 0). */
export function failedAttemptPay(plan: IRiderPayPlan, currency: string): number {
  return quantizeToCurrency(Math.max(0, plan.failedAttemptPay || 0), currency);
}

export function returnPay(plan: IRiderPayPlan, currency: string): number {
  return quantizeToCurrency(Math.max(0, plan.returnPay || 0), currency);
}

/**
 * The target a count of deliveries reaches in a period: the highest tier at or
 * below the count, or none. Only that one pays (module spec §7, "the highest
 * tier reached pays once").
 */
export function reachedTarget(
  plan: IRiderPayPlan,
  period: IRiderPayTarget["period"],
  deliveries: number,
): IRiderPayTarget | null {
  const reached = (plan.targets ?? [])
    .filter((target) => target.period === period && target.deliveries <= deliveries && target.bonus > 0)
    .sort((a, b) => b.deliveries - a.deliveries || b.bonus - a.bonus);
  return reached[0] ?? null;
}

/**
 * The plan a rider earns under: their own `payPlanId`, else the store's
 * `isDefault` plan, else the first one — so a store with exactly one plan
 * never has to mark it default.
 */
export function resolveRiderPayPlan(
  plans: readonly IRiderPayPlan[],
  payPlanId?: string | null,
): IRiderPayPlan | null {
  if (payPlanId) {
    const chosen = plans.find((plan) => plan.id === payPlanId);
    if (chosen) return chosen;
  }
  return plans.find((plan) => plan.isDefault) ?? plans[0] ?? null;
}
