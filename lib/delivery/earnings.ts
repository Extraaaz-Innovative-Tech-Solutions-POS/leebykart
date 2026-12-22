import { connectDB } from "@/lib/db";
import { quantizeToCurrency } from "@/lib/intl/money";
import { DeliveryJob, DELIVERY_JOB_STATUS } from "@/models/delivery-job.model";
import { RiderWalletEntry } from "@/models/rider-wallet-entry.model";
import { getSettings } from "@/models/settings.model";
import { reachedTarget } from "./pay-engine";
import { periodBounds, periodKey, resolveTimeZone, type PayPeriod } from "./periods";
import { planForRider } from "./rider-plan";

/**
 * What a rider has earned in the current day, week (Monday to Sunday) or
 * month of the store's delivery time zone (module spec §12, the app's
 * Earnings screen), with progress towards the plan's targets. Built from the
 * jobs and the wallet's statement, so it agrees with what the wallet shows.
 */
export interface EarningsView {
  period: PayPeriod;
  from: string;
  to: string;
  currency: string;
  deliveries: number;
  km: number;
  byType: {
    deliveryPay: number;
    attemptPay: number;
    returnPay: number;
    tips: number;
    bonuses: number;
    salary: number;
    deductions: number;
  };
  total: number;
  target?: {
    reached?: { deliveries: number; bonus: number };
    next?: { deliveries: number; bonus: number };
  };
}

async function totalsByType(riderId: unknown, start: Date, end: Date): Promise<Map<string, number>> {
  const rows = await RiderWalletEntry.aggregate<{ _id: string; amount: number }>([
    { $match: { riderId, createdAt: { $gte: start, $lt: end } } },
    { $group: { _id: "$type", amount: { $sum: "$amount" } } },
  ]);
  return new Map(rows.map((row) => [row._id, row.amount]));
}

export async function riderEarnings(riderId: unknown, period: PayPeriod, now = new Date()): Promise<EarningsView> {
  await connectDB();
  const settings = await getSettings();
  const timeZone = resolveTimeZone(settings.delivery?.timeZone);
  const currency = settings.general.defaultCurrency;
  const q = (value: number) => quantizeToCurrency(value, currency);
  const { start, end } = periodBounds(period, periodKey(period, now, timeZone), timeZone);

  const [jobs, byType, plan] = await Promise.all([
    DeliveryJob.aggregate<{ count: number; km: number }>([
      { $match: { riderId, status: DELIVERY_JOB_STATUS.DELIVERED, deliveredAt: { $gte: start, $lt: end } } },
      { $group: { _id: null, count: { $sum: 1 }, km: { $sum: { $ifNull: ["$distanceKm", 0] } } } },
    ]),
    totalsByType(riderId, start, end),
    planForRider(riderId, settings),
  ]);
  const deliveries = jobs[0]?.count ?? 0;
  const amount = (type: string) => q(byType.get(type) ?? 0);
  const view: EarningsView = {
    period,
    from: start.toISOString(),
    to: end.toISOString(),
    currency,
    deliveries,
    km: Math.round((jobs[0]?.km ?? 0) * 100) / 100,
    byType: {
      deliveryPay: amount("delivery_pay"),
      attemptPay: amount("attempt_pay"),
      returnPay: amount("return_pay"),
      tips: amount("tip"),
      bonuses: amount("bonus"),
      salary: amount("salary"),
      deductions: amount("deduction"),
    },
    total: 0,
  };
  const b = view.byType;
  view.total = q(b.deliveryPay + b.attemptPay + b.returnPay + b.tips + b.bonuses + b.salary - b.deductions);

  const tiers = (plan?.targets ?? []).filter((target) => target.period === period && target.bonus > 0);
  if (tiers.length > 0) {
    const reached = plan ? reachedTarget(plan, period, deliveries) : null;
    const next = tiers
      .filter((target) => target.deliveries > deliveries)
      .sort((a, b2) => a.deliveries - b2.deliveries)[0];
    view.target = {
      ...(reached ? { reached: { deliveries: reached.deliveries, bonus: reached.bonus } } : {}),
      ...(next ? { next: { deliveries: next.deliveries, bonus: next.bonus } } : {}),
    };
  }
  return view;
}

/** The figures the wallet screen leads with: today's and this week's. */
export async function walletPeriods(riderId: unknown, now = new Date()) {
  await connectDB();
  const settings = await getSettings();
  const timeZone = resolveTimeZone(settings.delivery?.timeZone);
  const currency = settings.general.defaultCurrency;
  const q = (value: number) => quantizeToCurrency(value, currency);
  const day = periodBounds("day", periodKey("day", now, timeZone), timeZone);
  const week = periodBounds("week", periodKey("week", now, timeZone), timeZone);

  const earnedIn = async (start: Date, end: Date) => {
    const rows = await RiderWalletEntry.aggregate<{ _id: null; amount: number }>([
      { $match: { riderId, createdAt: { $gte: start, $lt: end }, earningsDelta: { $gt: 0 } } },
      { $group: { _id: null, amount: { $sum: "$earningsDelta" } } },
    ]);
    return q(rows[0]?.amount ?? 0);
  };
  const [dayTotals, earnedToday, earnedWeek] = await Promise.all([
    totalsByType(riderId, day.start, day.end),
    earnedIn(day.start, day.end),
    earnedIn(week.start, week.end),
  ]);
  return {
    today: {
      earned: earnedToday,
      cashCollected: q(dayTotals.get("cash_collected") ?? 0),
      cashHandedIn: q(dayTotals.get("cash_handed_in") ?? 0),
    },
    thisWeek: { earned: earnedWeek },
  };
}
