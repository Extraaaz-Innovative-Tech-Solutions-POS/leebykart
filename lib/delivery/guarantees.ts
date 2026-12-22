import type { GuaranteeCondition, RiderGuarantee } from "@/contracts/mobile/rider/v1/me";
import { audit, createSystemAuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { formatCurrency, quantizeToCurrency } from "@/lib/intl/money";
import { DELIVERY_JOB_STATUS, DeliveryJob } from "@/models/delivery-job.model";
import { RiderDutySession } from "@/models/rider-duty-session.model";
import { RIDER_WALLET_ENTRY_TYPE, RiderWalletEntry } from "@/models/rider-wallet-entry.model";
import type { IRiderPayGuarantee, IRiderPayPlan } from "@/models/settings.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { resolveTimeZone, zonedParts } from "./periods";
import { planForRider } from "./rider-plan";
import { postRiderWalletEntry } from "./wallet-ops";

/**
 * Minimum guarantees (PLAN §6.2 M2b). A pay plan may promise: "Friday
 * 12:00-15:00, 600 if you are online 150 minutes and accept 80% of offers".
 * When such a window has closed, the pay run works out what the rider earned
 * inside it (delivery, attempt and return pay; not tips, not top-ups, not
 * bonuses), checks the conditions against their duty sessions, their offers and
 * their deliveries in the window, and posts the shortfall once, as a
 * `guarantee_top_up` with the key `guarantee:{rider}:{guarantee}:{window day}`.
 *
 * Windows are read in the store's time zone: a window belongs to the weekday it
 * begins on, and one whose `to` is not after its `from` runs past midnight into
 * the next day. Everything is measured over the window's own instants, so a
 * duty session that began before it or ends after it counts only for the part
 * inside it.
 *
 * Acceptance and declines come from the offers made in the window (the jobs'
 * `declines` and the "assigned by offer" line of their history), not from the
 * rider's lifetime counters. A rider who was offered nothing in the window has
 * nothing to decline, so their rate counts as 100%. A guarantee never pays a
 * rider who was not online at all in its window, whatever its conditions.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How far back a pay run looks for windows that closed, so a missed run is made up. */
export const GUARANTEE_LOOKBACK_HOURS = 72;

/** Pay that counts toward a guarantee. */
const GUARANTEED_PAY_TYPES = [
  RIDER_WALLET_ENTRY_TYPE.DELIVERY_PAY,
  RIDER_WALLET_ENTRY_TYPE.ATTEMPT_PAY,
  RIDER_WALLET_ENTRY_TYPE.RETURN_PAY,
];

// ---- windows

export interface GuaranteeSpan {
  guaranteeId: string;
  name: string;
  /** The store-time day the window begins on, `2026-10-23`. */
  dateKey: string;
  start: Date;
  end: Date;
}

const pad = (value: number) => String(value).padStart(2, "0");

function minutesOfDay(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes <= 24 * 60 ? minutes : null;
}

/** The instant a store-time wall clock (`minutes` past midnight on a calendar day) shows. */
function localInstant(year: number, month: number, day: number, minutes: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, 0, minutes);
  const offset = (instant: number) => {
    const local = zonedParts(new Date(instant), timeZone);
    return Math.round((Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - Math.floor(instant / 1000) * 1000) / MINUTE);
  };
  const first = guess - offset(guess) * MINUTE;
  return new Date(guess - offset(first) * MINUTE);
}

/** The window a guarantee has on the calendar day (`year-month-day`), or null when it has none that day. */
function spanOn(guarantee: IRiderPayGuarantee, year: number, month: number, day: number, timeZone: string): GuaranteeSpan | null {
  const from = minutesOfDay(guarantee.from);
  const to = minutesOfDay(guarantee.to);
  if (from === null || to === null || from >= 24 * 60) return null;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (!(guarantee.days ?? []).includes(weekday)) return null;
  const endsNextDay = to <= from;
  const endDay = new Date(Date.UTC(year, month - 1, day + (endsNextDay ? 1 : 0)));
  return {
    guaranteeId: guarantee.id,
    name: guarantee.name,
    dateKey: `${year}-${pad(month)}-${pad(day)}`,
    start: localInstant(year, month, day, from, timeZone),
    end: localInstant(endDay.getUTCFullYear(), endDay.getUTCMonth() + 1, endDay.getUTCDate(), to, timeZone),
  };
}

/** Every window of the guarantee that begins on a store-time day from `fromDay` to `toDay`, both included. */
function spansBetweenDays(guarantee: IRiderPayGuarantee, fromDay: Date, toDay: Date, timeZone: string): GuaranteeSpan[] {
  const spans: GuaranteeSpan[] = [];
  const first = zonedParts(fromDay, timeZone);
  const last = zonedParts(toDay, timeZone);
  const end = Date.UTC(last.year, last.month - 1, last.day);
  for (let cursor = Date.UTC(first.year, first.month - 1, first.day); cursor <= end; cursor += 24 * HOUR) {
    const date = new Date(cursor);
    const span = spanOn(guarantee, date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), timeZone);
    if (span && span.end > span.start) spans.push(span);
  }
  return spans;
}

/** The windows of a guarantee that closed after `after` and at or before `upTo`. */
export function guaranteeWindowsClosedBetween(guarantee: IRiderPayGuarantee, timeZone: string, after: Date, upTo: Date): GuaranteeSpan[] {
  // A window is at most a day long, so one that ends in range began the day before at the earliest.
  return spansBetweenDays(guarantee, new Date(after.getTime() - 25 * HOUR), upTo, timeZone).filter(
    (span) => span.end > after && span.end <= upTo,
  );
}

/** The windows of a guarantee that overlap `[from, to)`, soonest first. */
export function guaranteeWindowsOverlapping(guarantee: IRiderPayGuarantee, timeZone: string, from: Date, to: Date): GuaranteeSpan[] {
  return spansBetweenDays(guarantee, new Date(from.getTime() - 25 * HOUR), to, timeZone)
    .filter((span) => span.end > from && span.start < to)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

export const guaranteeWindowKey = (riderId: unknown, span: Pick<GuaranteeSpan, "guaranteeId" | "dateKey">) =>
  `guarantee:${String(riderId)}:${span.guaranteeId}:${span.dateKey}`;

// ---- measuring

export interface WindowFacts {
  /** Delivery, attempt and return pay posted inside the window. */
  pay: number;
  onlineMinutes: number;
  deliveries: number;
  accepted: number;
  declined: number;
  expired: number;
}

const NO_FACTS: WindowFacts = { pay: 0, onlineMinutes: 0, deliveries: 0, accepted: 0, declined: 0, expired: 0 };

/** Minutes a rider was on duty inside `[start, end)`; a session still open runs until `now`. */
export function onlineMinutesIn(
  sessions: Array<{ startedAt: Date; endedAt?: Date | null }>,
  start: Date,
  end: Date,
  now: Date,
): number {
  let total = 0;
  for (const session of sessions) {
    const from = Math.max(new Date(session.startedAt).getTime(), start.getTime());
    const to = Math.min(session.endedAt ? new Date(session.endedAt).getTime() : now.getTime(), end.getTime(), now.getTime());
    if (to > from) total += to - from;
  }
  return Math.floor(total / MINUTE);
}

export type FactsLoader = (riderIds: unknown[], start: Date, end: Date, now: Date, withOffers: boolean) => Promise<Map<string, WindowFacts>>;

/** What each rider did inside `[start, end)`, from the wallet, the duty sessions and the jobs. */
export const loadWindowFacts: FactsLoader = async (riderIds, start, end, now, withOffers) => {
  await connectDB();
  const facts = new Map<string, WindowFacts>();
  const of = (id: unknown) => {
    const key = String(id);
    let row = facts.get(key);
    if (!row) {
      row = { ...NO_FACTS };
      facts.set(key, row);
    }
    return row;
  };
  const upTo = end < now ? end : now;

  const [pay, sessions, deliveries] = await Promise.all([
    RiderWalletEntry.aggregate<{ _id: unknown; amount: number }>([
      { $match: { riderId: { $in: riderIds }, type: { $in: GUARANTEED_PAY_TYPES }, createdAt: { $gte: start, $lt: end } } },
      { $group: { _id: "$riderId", amount: { $sum: "$amount" } } },
    ]),
    RiderDutySession.find({
      riderId: { $in: riderIds },
      startedAt: { $lt: end },
      $or: [{ open: true }, { endedAt: { $gt: start } }],
    })
      .select("riderId startedAt endedAt")
      .lean<Array<{ riderId: unknown; startedAt: Date; endedAt?: Date }>>(),
    DeliveryJob.aggregate<{ _id: unknown; count: number }>([
      { $match: { riderId: { $in: riderIds }, status: DELIVERY_JOB_STATUS.DELIVERED, deliveredAt: { $gte: start, $lt: end } } },
      { $group: { _id: "$riderId", count: { $sum: 1 } } },
    ]),
  ]);
  for (const row of pay) of(row._id).pay = row.amount;
  for (const row of deliveries) of(row._id).deliveries = row.count;
  const byRider = new Map<string, Array<{ startedAt: Date; endedAt?: Date }>>();
  for (const session of sessions) {
    const list = byRider.get(String(session.riderId)) ?? [];
    list.push(session);
    byRider.set(String(session.riderId), list);
  }
  for (const [id, list] of byRider) of(id).onlineMinutes = onlineMinutesIn(list, start, upTo, now);

  if (withOffers) {
    const [declines, accepts] = await Promise.all([
      DeliveryJob.aggregate<{ _id: { riderId: unknown; reason: string }; count: number }>([
        { $match: { declines: { $elemMatch: { riderId: { $in: riderIds }, at: { $gte: start, $lt: end } } } } },
        { $unwind: "$declines" },
        { $match: { "declines.riderId": { $in: riderIds }, "declines.at": { $gte: start, $lt: end } } },
        { $group: { _id: { riderId: "$declines.riderId", reason: "$declines.reason" }, count: { $sum: 1 } } },
      ]),
      DeliveryJob.aggregate<{ _id: unknown; count: number }>([
        { $match: { riderId: { $in: riderIds }, history: { $elemMatch: { event: "assigned", note: "offer", at: { $gte: start, $lt: end } } } } },
        { $group: { _id: "$riderId", count: { $sum: 1 } } },
      ]),
    ]);
    for (const row of declines) of(row._id.riderId)[row._id.reason === "expired" ? "expired" : "declined"] += row.count;
    for (const row of accepts) of(row._id).accepted = row.count;
  }
  return facts;
};

const wantsOffers = (guarantee: IRiderPayGuarantee) =>
  typeof guarantee.conditions?.minAcceptanceRate === "number" || typeof guarantee.conditions?.maxDeclines === "number";

const oneDecimal = (value: number) => Math.round(value * 10) / 10;

/** Share of the offers made in the window that the rider accepted, 0 to 100; 100 when none were made. */
export function acceptanceRate(facts: Pick<WindowFacts, "accepted" | "declined" | "expired">): number {
  const offers = facts.accepted + facts.declined + facts.expired;
  return offers > 0 ? (facts.accepted / offers) * 100 : 100;
}

export interface GuaranteeOutcome {
  earned: number;
  /** What the store would make up now: the guarantee less the pay inside the window; 0 when none is owed. */
  shortfall: number;
  conditions: GuaranteeCondition[];
  /** Every condition holds, and the rider was online at some point in the window. */
  eligible: boolean;
  /** `shortfall`, but only when eligible. */
  payable: number;
}

export function evaluateGuarantee(guarantee: IRiderPayGuarantee, facts: WindowFacts, currency: string): GuaranteeOutcome {
  const rules = guarantee.conditions ?? {};
  const conditions: GuaranteeCondition[] = [];
  if (typeof rules.minOnlineMinutes === "number") {
    conditions.push({ kind: "minOnlineMinutes", target: rules.minOnlineMinutes, current: facts.onlineMinutes, met: facts.onlineMinutes >= rules.minOnlineMinutes });
  }
  if (typeof rules.minAcceptanceRate === "number") {
    const rate = acceptanceRate(facts);
    conditions.push({ kind: "minAcceptanceRate", target: rules.minAcceptanceRate, current: oneDecimal(rate), met: rate >= rules.minAcceptanceRate });
  }
  if (typeof rules.minDeliveries === "number") {
    conditions.push({ kind: "minDeliveries", target: rules.minDeliveries, current: facts.deliveries, met: facts.deliveries >= rules.minDeliveries });
  }
  if (typeof rules.maxDeclines === "number") {
    // Turning an offer down. Letting one lapse lowers the acceptance rate instead.
    conditions.push({ kind: "maxDeclines", target: rules.maxDeclines, current: facts.declined, met: facts.declined <= rules.maxDeclines });
  }
  const earned = quantizeToCurrency(facts.pay, currency);
  const shortfall = Math.max(0, quantizeToCurrency(guarantee.amount - earned, currency));
  const eligible = facts.onlineMinutes > 0 && conditions.every((condition) => condition.met);
  return { earned, shortfall, conditions, eligible, payable: eligible ? shortfall : 0 };
}

// ---- the pay run

export interface GuaranteeRider {
  riderId: unknown;
  plan: IRiderPayPlan | null;
}

/**
 * Posts the shortfall of every guarantee window that has closed, once. Safe to
 * run again and again: a window's key names the rider, the guarantee and the
 * day, so a repeat posts nothing. Windows that closed up to
 * `GUARANTEE_LOOKBACK_HOURS` ago are looked at, so a pay run that did not run
 * is made up for by the next one.
 */
export async function postGuaranteeTopUps(options: {
  now: Date;
  timeZone: string;
  currency: string;
  riders: GuaranteeRider[];
  /** `Date.now()` at which to stop. */
  deadline?: number;
  loadFacts?: FactsLoader;
}): Promise<{ paid: number; failed: number }> {
  const { now, timeZone, currency } = options;
  const loadFacts = options.loadFacts ?? loadWindowFacts;
  const outcome = { paid: 0, failed: 0 };

  const byPlan = new Map<string, { plan: IRiderPayPlan; riderIds: unknown[] }>();
  for (const rider of options.riders) {
    if (!rider.plan?.guarantees?.length) continue;
    const entry = byPlan.get(rider.plan.id) ?? { plan: rider.plan, riderIds: [] };
    entry.riderIds.push(rider.riderId);
    byPlan.set(rider.plan.id, entry);
  }
  if (!byPlan.size) return outcome;

  const after = new Date(now.getTime() - GUARANTEE_LOOKBACK_HOURS * HOUR);
  for (const { plan, riderIds } of byPlan.values()) {
    for (const guarantee of plan.guarantees ?? []) {
      if (!(guarantee.amount > 0)) continue;
      for (const span of guaranteeWindowsClosedBetween(guarantee, timeZone, after, now)) {
        if (options.deadline && Date.now() > options.deadline) return outcome;
        let facts: Map<string, WindowFacts>;
        try {
          facts = await loadFacts(riderIds, span.start, span.end, now, wantsOffers(guarantee));
        } catch (error) {
          outcome.failed += 1;
          console.error("The pay run could not measure a guarantee window", guarantee.id, span.dateKey, error);
          continue;
        }
        for (const riderId of riderIds) {
          const measured = evaluateGuarantee(guarantee, facts.get(String(riderId)) ?? NO_FACTS, currency);
          if (!(measured.payable > 0)) continue;
          try {
            const key = guaranteeWindowKey(riderId, span);
            const written = await postRiderWalletEntry({
              actorId: "system",
              occurredAt: now,
              entry: {
                riderId,
                type: RIDER_WALLET_ENTRY_TYPE.GUARANTEE_TOP_UP,
                amount: measured.payable,
                currency,
                earningsDelta: measured.payable,
                cashHeldDelta: 0,
                book: "own",
                plan: { id: plan.id, version: plan.updatedAt },
                note: `Guarantee "${guarantee.name}" ${span.dateKey} ${guarantee.from}-${guarantee.to}: earned ${formatCurrency(measured.earned, currency, "en")} of ${formatCurrency(guarantee.amount, currency, "en")}`,
                key,
              },
            });
            if (!written.created) continue;
            outcome.paid += 1;
            await audit(createSystemAuditContext(), {
              action: "GUARANTEE_PAID",
              resource: "rider",
              resourceId: String(riderId),
              subjectUserId: String(riderId),
              changes: { summary: `Guarantee "${guarantee.name}" made up ${formatCurrency(measured.payable, currency, "en")} for ${span.dateKey}.` },
              metadata: { riderId: String(riderId), guaranteeId: guarantee.id, window: span.dateKey, amount: measured.payable, key },
            });
          } catch (error) {
            outcome.failed += 1;
            console.error("The pay run could not post a guarantee top-up", riderId, guarantee.id, span.dateKey, error);
          }
        }
      }
    }
  }
  return outcome;
}

// ---- the rider's view

/** The guarantee window running at `now` that ends soonest, as the Rider app shows it; none when no window runs. */
export async function currentGuaranteeFor(
  riderId: unknown,
  plan: IRiderPayPlan | null,
  timeZone: string,
  currency: string,
  now: Date = new Date(),
  loadFacts: FactsLoader = loadWindowFacts,
): Promise<RiderGuarantee | undefined> {
  let best: { guarantee: IRiderPayGuarantee; span: GuaranteeSpan } | null = null;
  for (const guarantee of plan?.guarantees ?? []) {
    if (!(guarantee.amount > 0)) continue;
    for (const span of guaranteeWindowsOverlapping(guarantee, timeZone, now, new Date(now.getTime() + 1))) {
      if (span.start <= now && span.end > now && (!best || span.end < best.span.end)) best = { guarantee, span };
    }
  }
  if (!best) return undefined;
  const facts = (await loadFacts([riderId], best.span.start, best.span.end, now, wantsOffers(best.guarantee))).get(String(riderId)) ?? NO_FACTS;
  const measured = evaluateGuarantee(best.guarantee, facts, currency);
  return {
    name: best.guarantee.name,
    endsAt: best.span.end.toISOString(),
    guaranteed: best.guarantee.amount,
    earned: measured.earned,
    conditions: measured.conditions,
  };
}

/** `currentGuaranteeFor` for the rider's own plan, which never fails the caller. */
export async function currentGuaranteeOfRider(riderId: unknown, now: Date = new Date()): Promise<RiderGuarantee | undefined> {
  try {
    const settings = await getSettings();
    const plan = await planForRider(riderId, settings);
    if (!plan?.guarantees?.length) return undefined;
    return await currentGuaranteeFor(riderId, plan, resolveTimeZone(settings.delivery?.timeZone), settings.general.defaultCurrency, now);
  } catch (error) {
    console.error("Could not work out a rider's running guarantee", riderId, error);
    return undefined;
  }
}

// ---- the admin's views

export interface RiderGuaranteeWindow {
  guaranteeId: string;
  name: string;
  from: string;
  to: string;
  dateKey: string;
  start: string;
  end: string;
  state: "upcoming" | "running" | "closed";
  guaranteed: number;
  earned: number;
  onlineMinutes: number;
  conditions: GuaranteeCondition[];
  /** What was posted for a closed window; null when nothing was. */
  paid: number | null;
  /** What would be (or was) owed now by the rider's numbers; 0 when a condition fails. */
  owed: number;
}

/** One rider's guarantee windows from `from` to `to`, for the rider page. */
export async function riderGuaranteeWindows(riderId: unknown, from: Date, to: Date, now: Date = new Date()): Promise<{ currency: string; windows: RiderGuaranteeWindow[] }> {
  await connectDB();
  const settings = await getSettings();
  const timeZone = resolveTimeZone(settings.delivery?.timeZone);
  const currency = settings.general.defaultCurrency;
  const plan = await planForRider(riderId, settings);
  const windows: RiderGuaranteeWindow[] = [];
  for (const guarantee of plan?.guarantees ?? []) {
    for (const span of guaranteeWindowsOverlapping(guarantee, timeZone, from, to)) {
      const started = span.start <= now;
      const facts = started
        ? (await loadWindowFacts([riderId], span.start, span.end, now, wantsOffers(guarantee))).get(String(riderId)) ?? NO_FACTS
        : NO_FACTS;
      const measured = evaluateGuarantee(guarantee, facts, currency);
      const closed = span.end <= now;
      const posted = closed
        ? await RiderWalletEntry.findOne({ key: guaranteeWindowKey(riderId, span) }).select("amount").lean<{ amount: number } | null>()
        : null;
      windows.push({
        guaranteeId: guarantee.id,
        name: guarantee.name,
        from: guarantee.from,
        to: guarantee.to,
        dateKey: span.dateKey,
        start: span.start.toISOString(),
        end: span.end.toISOString(),
        state: closed ? "closed" : started ? "running" : "upcoming",
        guaranteed: guarantee.amount,
        earned: measured.earned,
        onlineMinutes: facts.onlineMinutes,
        conditions: measured.conditions,
        paid: posted ? posted.amount : null,
        owed: measured.payable,
      });
    }
  }
  windows.sort((a, b) => a.start.localeCompare(b.start));
  return { currency, windows };
}

export interface GuaranteeReportRow {
  riderId: string;
  riderName: string;
  guaranteeId: string;
  guaranteeName: string;
  /** The store-time day the window began on. */
  window: string;
  amount: number;
  paidAt: string;
}

export interface GuaranteeReportWindow {
  guaranteeId: string;
  guaranteeName: string;
  window: string;
  riders: number;
  total: number;
}

const REPORT_KEY = /^guarantee:([0-9a-f]{24}):(.+):(\d{4}-\d{2}-\d{2})$/;

/** Guarantee top-ups paid between `from` and `to` (the time they were posted), grouped by window. */
export async function buildGuaranteeReport(range: { from: Date; to: Date }): Promise<{
  currency: string;
  total: number;
  windows: GuaranteeReportWindow[];
  rows: GuaranteeReportRow[];
}> {
  await connectDB();
  const settings = await getSettings();
  const currency = settings.general.defaultCurrency;
  const names = new Map<string, string>();
  for (const plan of settings.riderPay?.plans ?? []) for (const guarantee of plan.guarantees ?? []) names.set(guarantee.id, guarantee.name);

  const entries = await RiderWalletEntry.find({
    type: RIDER_WALLET_ENTRY_TYPE.GUARANTEE_TOP_UP,
    createdAt: { $gte: range.from, $lt: range.to },
  })
    .select("riderId amount key note createdAt")
    .sort({ createdAt: -1 })
    .limit(5000)
    .lean<Array<{ riderId: unknown; amount: number; key: string; note?: string; createdAt: Date }>>();

  const riderIds = [...new Set(entries.map((entry) => String(entry.riderId)))];
  const users = riderIds.length
    ? await User.find({ _id: { $in: riderIds } }).select("name").lean<Array<{ _id: unknown; name?: string }>>()
    : [];
  const riderNames = new Map(users.map((user) => [String(user._id), user.name || ""]));

  const rows: GuaranteeReportRow[] = [];
  const grouped = new Map<string, GuaranteeReportWindow>();
  for (const entry of entries) {
    const match = REPORT_KEY.exec(entry.key);
    if (!match) continue;
    const [, riderId, guaranteeId, window] = match;
    const guaranteeName = names.get(guaranteeId) ?? /^Guarantee "(.*)" \d{4}-/.exec(entry.note ?? "")?.[1] ?? guaranteeId;
    rows.push({ riderId, riderName: riderNames.get(riderId) ?? "", guaranteeId, guaranteeName, window, amount: entry.amount, paidAt: new Date(entry.createdAt).toISOString() });
    const key = `${guaranteeId}:${window}`;
    const row = grouped.get(key) ?? { guaranteeId, guaranteeName, window, riders: 0, total: 0 };
    row.riders += 1;
    row.total = quantizeToCurrency(row.total + entry.amount, currency);
    grouped.set(key, row);
  }
  const windows = [...grouped.values()].sort((a, b) => b.window.localeCompare(a.window) || a.guaranteeName.localeCompare(b.guaranteeName));
  return { currency, total: quantizeToCurrency(rows.reduce((sum, row) => sum + row.amount, 0), currency), windows, rows };
}
