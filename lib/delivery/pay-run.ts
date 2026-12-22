import { connectDB } from "@/lib/db";
import { quantizeToCurrency } from "@/lib/intl/money";
import { DeliveryJob, DELIVERY_JOB_STATUS } from "@/models/delivery-job.model";
import { RiderProfile, type IRiderPayoutOverride } from "@/models/rider-profile.model";
import { RIDER_WALLET_ENTRY_TYPE } from "@/models/rider-wallet-entry.model";
import { getSettings, type IRiderPayPlan } from "@/models/settings.model";
import { reachedTarget } from "./pay-engine";
import { closedPeriods, daysInMonth, periodBounds, resolveTimeZone, zonedParts, type PayPeriod } from "./periods";
import { postGuaranteeTopUps } from "./guarantees";
import { dueScheduleKey, resolvePayoutRules } from "./payout-schedule";
import { draftScheduledPayout } from "./payouts";
import { planForRider } from "./rider-plan";
import { postRiderWalletEntry } from "./wallet-ops";
import { recoverExtraDeliveryPay } from "./attempt-pay";

/**
 * The daily pay run (module spec §7): once a day, in the store's delivery time
 * zone, finished periods are closed — target bonuses for the day, week (Monday
 * to Sunday) and month are paid and monthly salaries posted on the 1st — and,
 * when the store's chosen payout weekday or day and cut-off come round,
 * payouts are drafted. Running it twice never pays
 * anything twice: every entry has a key that names its rider and period, and
 * every draft names its rider and pay period.
 *
 * It looks back over the last few finished periods, not just the latest, so a
 * day the cron missed is made up on the next run.
 */
const LOOKBACK: Record<PayPeriod, number> = { day: 3, week: 2, month: 2 };

export interface PayRunResult {
  skipped?: "delivery_off";
  timeZone: string;
  salaries: number;
  bonuses: number;
  guarantees: number;
  drafts: number;
  failed: number;
}

const WORDS: Record<PayPeriod, string> = { day: "a day", week: "a week", month: "a month" };

/** The share of a month a rider who started part-way through it is paid: from their start date to the month's end. */
export function proratedSalary(plan: Pick<IRiderPayPlan, "monthlySalary">, monthKey: string, startedAt: Date, timeZone: string, currency: string): number {
  const salary = plan.monthlySalary ?? 0;
  if (!(salary > 0)) return 0;
  const bounds = periodBounds("month", monthKey, timeZone);
  if (startedAt >= bounds.end) return 0;
  if (startedAt <= bounds.start) return quantizeToCurrency(salary, currency);
  const local = zonedParts(startedAt, timeZone);
  const days = daysInMonth(monthKey);
  return quantizeToCurrency((salary * (days - local.day + 1)) / days, currency);
}

async function deliveriesByRider(period: PayPeriod, key: string, timeZone: string): Promise<Map<string, number>> {
  const { start, end } = periodBounds(period, key, timeZone);
  const rows = await DeliveryJob.aggregate<{ _id: unknown; count: number }>([
    { $match: { status: DELIVERY_JOB_STATUS.DELIVERED, deliveredAt: { $gte: start, $lt: end }, riderId: { $exists: true } } },
    { $group: { _id: "$riderId", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

export async function runRiderPayRun(options: { now?: Date; budgetMs?: number } = {}): Promise<PayRunResult> {
  await connectDB();
  const now = options.now ?? new Date();
  const deadline = Date.now() + (options.budgetMs ?? 45_000);
  await recoverExtraDeliveryPay(100, Math.min(5000, Math.max(0, deadline - Date.now())));
  const settings = await getSettings();
  const timeZone = resolveTimeZone(settings.delivery?.timeZone);
  const result: PayRunResult = { timeZone, salaries: 0, bonuses: 0, guarantees: 0, drafts: 0, failed: 0 };
  if (!settings.delivery?.enabled) return { ...result, skipped: "delivery_off" };

  const currency = settings.general.defaultCurrency;
  const riders = await RiderProfile.find({ isActive: true })
    .select("userId createdAt payoutOverride")
    .lean<Array<{ userId: unknown; createdAt: Date; payoutOverride?: IRiderPayoutOverride }>>();
  const plans = new Map<string, IRiderPayPlan | null>();
  for (const rider of riders) plans.set(String(rider.userId), await planForRider(rider.userId, settings));
  const system = "system";

  const guarded = async (work: () => Promise<boolean>): Promise<boolean> => {
    try {
      return await work();
    } catch (error) {
      result.failed += 1;
      console.error("The rider pay run could not post an entry", error);
      return false;
    }
  };

  // ---- target bonuses: the highest tier a finished period reached
  for (const period of ["day", "week", "month"] as const) {
    if (!riders.some((rider) => plans.get(String(rider.userId))?.targets?.some((target) => target.period === period))) continue;
    for (const key of closedPeriods(period, now, timeZone, LOOKBACK[period])) {
      const counts = await deliveriesByRider(period, key, timeZone);
      for (const rider of riders) {
        if (Date.now() > deadline) return result;
        const id = String(rider.userId);
        const plan = plans.get(id);
        const deliveries = counts.get(id) ?? 0;
        const target = plan && deliveries > 0 ? reachedTarget(plan, period, deliveries) : null;
        if (!plan || !target) continue;
        const posted = await guarded(async () => {
          const written = await postRiderWalletEntry({
            actorId: system,
            occurredAt: now,
            entry: {
              riderId: rider.userId,
              type: RIDER_WALLET_ENTRY_TYPE.BONUS,
              amount: quantizeToCurrency(target.bonus, currency),
              currency,
              earningsDelta: quantizeToCurrency(target.bonus, currency),
              cashHeldDelta: 0,
              book: "own",
              plan: { id: plan.id, version: plan.updatedAt },
              note: `Target: ${target.deliveries} deliveries in ${WORDS[period]} (${key})`,
              key: `rider-wallet:target:${id}:${period}:${key}`,
            },
          });
          return written.created;
        });
        if (posted) result.bonuses += 1;
      }
    }
  }

  // ---- monthly salaries, on the 1st for the month before
  for (const key of closedPeriods("month", now, timeZone, LOOKBACK.month)) {
    for (const rider of riders) {
      if (Date.now() > deadline) return result;
      const id = String(rider.userId);
      const plan = plans.get(id);
      if (!plan) continue;
      const amount = proratedSalary(plan, key, rider.createdAt, timeZone, currency);
      if (!(amount > 0)) continue;
      const posted = await guarded(async () => {
        const written = await postRiderWalletEntry({
          actorId: system,
          occurredAt: now,
          entry: {
            riderId: rider.userId,
            type: RIDER_WALLET_ENTRY_TYPE.SALARY,
            amount,
            currency,
            earningsDelta: amount,
            cashHeldDelta: 0,
            book: "own",
            plan: { id: plan.id, version: plan.updatedAt },
            note: `Salary for ${key}`,
            key: `rider-wallet:salary:${id}:${key}`,
          },
        });
        return written.created;
      });
      if (posted) result.salaries += 1;
    }
  }

  // ---- minimum guarantees: the shortfall of every window that has closed (lib/delivery/guarantees.ts)
  const topUps = await postGuaranteeTopUps({
    now,
    timeZone,
    currency,
    deadline,
    riders: riders.map((rider) => ({ riderId: rider.userId, plan: plans.get(String(rider.userId)) ?? null })),
  });
  result.guarantees = topUps.paid;
  result.failed += topUps.failed;

  // ---- scheduled payouts, drafted when the chosen weekday or day and cut-off come round;
  // each rider's own hold, minimum and frequency are laid over the store's schedule
  for (const rider of riders) {
    if (Date.now() > deadline) return result;
    const rules = resolvePayoutRules(settings.riderPay?.scheduledPayouts, rider.payoutOverride);
    if (rules.hold) continue;
    const scheduleKey = dueScheduleKey(rules, now, timeZone);
    if (!scheduleKey) continue;
    const drafted = await guarded(async () =>
      Boolean(await draftScheduledPayout({ riderId: rider.userId, scheduleKey, minimum: rules.minimum, autoApprove: rules.autoApprove })),
    );
    if (drafted) result.drafts += 1;
  }

  // Pay-run entries are in the wallet statement; the audit log is for people's decisions.
  return result;
}
